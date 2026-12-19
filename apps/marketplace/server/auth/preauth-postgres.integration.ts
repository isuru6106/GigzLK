import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  PostgresPreauthContext,
  createPreauthContextHandler,
  PreauthError,
} from "./postgres-preauth-context.ts";
import type { PreauthContext } from "./preauth-context.ts";
const nonce = process.env.BFF_PREAUTH_ISOLATED_RUN,
  url = process.env.BFF_PREAUTH_TEST_DATABASE_URL;
if (!nonce || !/^[0-9a-f]{16}$/.test(nonce) || !url)
  throw Error("Use disposable pre-auth runner");
const parsed = new URL(url);
if (
  parsed.hostname !== "127.0.0.1" ||
  parsed.pathname !== "/preauth_" + nonce ||
  !parsed.port
)
  throw Error("Disposable fixture required");
const pool = new Pool({
    connectionString: url,
    max: 3,
    connectionTimeoutMillis: 1000,
  }),
  restoreEpoch = randomUUID(),
  origin = "https://localhost:18444";
const opaque = () => randomBytes(32).toString("base64url"),
  hash = (s: string) => createHash("sha256").update(s, "ascii").digest("hex");
const candidate = (now = Date.now()): PreauthContext =>
  Object.freeze({
    selector: opaque(),
    contextId: opaque(),
    epoch: opaque(),
    origin,
    application: "MARKETPLACE",
    issuedAt: now,
    expiresAt: now + 900000,
  });
const options = {
  profile: "REVIEWED_NON_PRODUCTION" as const,
  origin,
  restoreEpoch,
  assertCurrent() {},
};
const request = (cookie?: string) =>
  new Request(origin + "/api/v1/client-context", {
    headers: { origin, ...(cookie ? { cookie } : {}) },
  });
test("opaque PostgreSQL PreauthContextStore through the shared factory", async (t) => {
  try {
    await pool.query(
      await readFile(
        new URL("./postgres-preauth-context.sql", import.meta.url),
        "utf8",
      ),
    );
    const store = new PostgresPreauthContext(pool, options),
      handler = createPreauthContextHandler(store);
    let context: PreauthContext,
      token = "",
      cookie = "";
    await t.test("disabled control and absent composition deny", async () => {
      assert.equal((await handler(request())).status, 503);
      assert.equal(
        (await createPreauthContextHandler()(request())).status,
        503,
      );
    });
    await pool.query(
      "UPDATE bff_preauth_control SET enabled=true,restore_epoch=$1,retained_limit=100 WHERE id=1",
      [restoreEpoch],
    );
    await t.test(
      "factory has exact response/cookie; context and epoch are opaque, restore epoch separate",
      async () => {
        const r = await handler(request());
        assert.equal(r.status, 200);
        const body = await r.json();
        assert.deepEqual(Object.keys(body), ["csrfToken"]);
        token = body.csrfToken;
        const header = r.headers.get("set-cookie")!;
        cookie = header.split(";")[0];
        assert.ok(header.includes("Secure"));
        assert.ok(header.includes("HttpOnly"));
        assert.ok(header.includes("SameSite=Lax"));
        assert.ok(!header.includes("Max-Age="));
        const row = (await pool.query("SELECT * FROM bff_preauth_context"))
          .rows[0];
        assert.equal(row.id.length, 43);
        assert.equal(row.epoch.length, 43);
        assert.notEqual(row.epoch, restoreEpoch);
        assert.equal(row.restore_epoch, restoreEpoch);
        assert.equal(row.expires_at - row.created_at, 900000);
        assert.ok(!JSON.stringify(row).includes(cookie.split("=")[1]));
        const unconfirmed: PreauthContext = {
          selector: cookie.split("=")[1],
          contextId: row.id,
          epoch: row.epoch,
          origin,
          application: "MARKETPLACE",
          issuedAt: row.created_at.getTime(),
          expiresAt: row.expires_at.getTime(),
        };
        await assert.rejects(() => store.requireCsrf(unconfirmed, token, 0));
        context = (
          await store.resolveOrCreate(cookie.split("=")[1], candidate(), 0)
        ).context;
        await store.requireCsrf(context, token, Number.MAX_SAFE_INTEGER);
      },
    );
    await t.test(
      "tabs reuse one context and append tokens without cookie renewal or operation rebind",
      async () => {
        const results = await Promise.all([
          handler(request(cookie)),
          handler(request(cookie)),
        ]);
        for (const r of results) {
          assert.equal(r.status, 200);
          assert.equal(r.headers.get("set-cookie"), null);
          await store.requireCsrf(context, (await r.json()).csrfToken, 0);
        }
        await store.requireCsrf(context, token, 0);
        assert.equal(
          (await pool.query("SELECT count(*) FROM bff_preauth_context")).rows[0]
            .count,
          "1",
        );
      },
    );
    await t.test(
      "wrong context/epoch, foreign tokens and unknown selectors deny without replacement",
      async () => {
        for (const ctx of [
          { ...context, epoch: opaque() },
          { ...context, contextId: opaque() },
          { ...context, origin: "https://foreign.test" },
        ])
          await assert.rejects(() => store.requireCsrf(ctx, token, 0));
        await assert.rejects(() => store.requireCsrf(context, opaque(), 0));
        const r = await handler(request("gigzlk-preauth=" + opaque()));
        assert.equal(r.status, 503);
        assert.equal(r.headers.get("set-cookie"), null);
      },
    );
    await t.test(
      "capacity denies issuance, not original-context validation; identity cannot change",
      async () => {
        const total = (
          await pool.query(
            "SELECT (SELECT count(*) FROM bff_preauth_context)+(SELECT count(*) FROM bff_preauth_csrf) AS n",
          )
        ).rows[0].n;
        await pool.query("UPDATE bff_preauth_control SET retained_limit=$1", [
          total,
        ]);
        assert.equal((await handler(request(cookie))).status, 503);
        await store.requireCsrf(context, token, 0);
        await pool.query("UPDATE bff_preauth_control SET retained_limit=100");
        await assert.rejects(() =>
          pool.query("UPDATE bff_preauth_context SET epoch=$1 WHERE id=$2", [
            opaque(),
            context.contextId,
          ]),
        );
        await assert.rejects(() =>
          pool.query("DELETE FROM bff_preauth_context WHERE id=$1", [
            context.contextId,
          ]),
        );
      },
    );
    await t.test(
      "expired CSRF uses DB time even if caller supplies old clock",
      async () => {
        const expired = opaque();
        await pool.query(
          "WITH stamp AS(SELECT clock_timestamp()::timestamptz(3) t) INSERT INTO bff_preauth_csrf(digest,context_id,epoch,created_at,expires_at) SELECT $1,$2,$3,t-interval '6 minutes',t-interval '1 minute' FROM stamp",
          [hash(expired), context.contextId, context.epoch],
        );
        await assert.rejects(
          () => store.requireCsrf(context, expired, 0),
          PreauthError,
        );
      },
    );
    await t.test(
      "restore/control epoch cannot be a context epoch or silently roll over",
      async () => {
        const wrong = new PostgresPreauthContext(pool, {
          ...options,
          restoreEpoch: randomUUID(),
        });
        await assert.rejects(() => wrong.requireCsrf(context, token, 0));
        assert.throws(
          () =>
            new PostgresPreauthContext(pool, {
              ...options,
              restoreEpoch: opaque(),
            }),
        );
      },
    );
    await t.test(
      "database timestamps override a far-future candidate; immutable absolute TTL",
      async () => {
        const before = (
            await pool.query("SELECT clock_timestamp() AS now")
          ).rows[0].now.getTime(),
          c = candidate(Date.now() + 1000000000);
        const r = await store.resolveOrCreate(undefined, c, 0);
        assert.equal(r.context.contextId, c.contextId);
        assert.ok(r.context.issuedAt >= before);
        assert.ok(r.context.issuedAt < c.issuedAt);
        assert.equal(r.context.expiresAt - r.context.issuedAt, 900000);
        await store.resolveOrCreate(c.selector, candidate(), 0); // Browser cookie confirmation is separate from allocation.
        const tok = opaque();
        await store.issueCsrf(
          r.context,
          tok,
          Number.MAX_SAFE_INTEGER,
          Number.MAX_SAFE_INTEGER,
        );
        const row = (
          await pool.query(
            "SELECT extract(epoch FROM(expires_at-created_at))*1000 AS ttl FROM bff_preauth_csrf WHERE digest=$1",
            [hash(tok)],
          )
        ).rows[0];
        assert.ok(Number(row.ttl) <= 300000);
        await store.requireCsrf(r.context, tok, 0);
      },
    );
    await t.test(
      "concurrent first allocations serialize; an unconfirmed allocation fences other replicas",
      async () => {
        const results = await Promise.allSettled([
          handler(request()),
          handler(request()),
        ]);
        const responses = results.map((r) => {
          assert.equal(r.status, "fulfilled");
          return (r as PromiseFulfilledResult<Response>).value;
        });
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 503]);
        const selected = responses.find((r) => r.status === 200)!;
        const selector = selected.headers
          .get("set-cookie")!
          .split(";")[0]
          .split("=")[1];
        await store.resolveOrCreate(selector, candidate(), 0);
      },
    );
    await t.test(
      "lost allocation COMMIT ACK retains original row and prevents replacement across replicas",
      async () => {
        let rollback = false;
        const wrapper = {
          async connect() {
            const c = await pool.connect();
            return {
              async query(sql: string, ...args: unknown[]) {
                if (sql === "ROLLBACK") rollback = true;
                const r = await c.query(sql, ...(args as []));
                if (sql === "COMMIT") throw Error("synthetic lost ACK");
                return r;
              },
              release: (bad: boolean) => c.release(bad),
            };
          },
        } as unknown as Pool;
        const c = candidate(),
          lost = new PostgresPreauthContext(wrapper, options);
        await assert.rejects(() => lost.resolveOrCreate(undefined, c, 0));
        assert.equal(rollback, false);
        assert.equal(
          (
            await pool.query(
              "SELECT count(*) FROM bff_preauth_context WHERE id=$1",
              [c.contextId],
            )
          ).rows[0].count,
          "1",
        );
        await assert.rejects(() =>
          lost.resolveOrCreate(undefined, candidate(), 0),
        );
        const other = new PostgresPreauthContext(pool, options);
        await assert.rejects(() =>
          other.resolveOrCreate(undefined, candidate(), 0),
        );
      },
    );
  } finally {
    await pool.end();
  }
});
