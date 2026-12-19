import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  PostgresPreauthContext,
  createPreauthContextHandler,
  PreauthError,
} from "./postgres-preauth-context.ts";
const origin = "https://marketplace.example.test",
  epoch = randomUUID();
const nonce = process.env.BFF_PREAUTH_ISOLATED_RUN;
if (
  !nonce ||
  !/^[0-9a-f]{16}$/.test(nonce) ||
  !process.env.BFF_PREAUTH_TEST_DATABASE_URL
)
  throw Error("Run only through the disposable pre-auth runner");
const fixtureUrl = new URL(process.env.BFF_PREAUTH_TEST_DATABASE_URL);
if (
  fixtureUrl.hostname !== "127.0.0.1" ||
  fixtureUrl.pathname !== "/preauth_" + nonce ||
  !fixtureUrl.port
)
  throw Error("Disposable pre-auth database required");
const pool = new Pool({
  connectionString: process.env.BFF_PREAUTH_TEST_DATABASE_URL,
  max: 3,
  connectionTimeoutMillis: 1000,
});
const options = {
  profile: "REVIEWED_NON_PRODUCTION" as const,
  origin,
  epoch,
  assertCurrent() {},
};
const request = (cookie?: string, csrf?: string) =>
  new Request(origin + "/api/v1/client-context", {
    method: csrf ? "POST" : "GET",
    headers: {
      origin,
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
  });
test("real PostgreSQL pre-auth lifecycle; fixture authority grants no authenticated custody", async (t) => {
  try {
    await pool.query(
      await readFile(
        new URL("./postgres-preauth-context.sql", import.meta.url),
        "utf8",
      ),
    );
    const store = new PostgresPreauthContext(pool, options),
      handler = createPreauthContextHandler(store);
    let cookie = "",
      csrf = "",
      contextId = "";
    await t.test("default controls and absent composition deny", async () => {
      assert.equal((await handler(request())).status, 503);
      assert.equal(
        (await createPreauthContextHandler()(request())).status,
        503,
      );
    });
    await pool.query(
      "UPDATE bff_preauth_control SET enabled=true,epoch=$1,retained_limit=100 WHERE id=1",
      [epoch],
    );
    await t.test(
      "15m absolute context, 5m CSRF and secure host-only cookie; raw selectors absent",
      async () => {
        const response = await handler(request());
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(Object.keys(body), ["csrfToken"]);
        csrf = body.csrfToken;
        const set = response.headers.get("set-cookie")!;
        assert.match(set, /HttpOnly; SameSite=Lax/);
        assert.match(set, /; Secure$/);
        assert.ok(!set.includes("Domain="));
        cookie = set.split(";")[0];
        const rows = await pool.query(
          "SELECT c.id,selector_digest,extract(epoch FROM(c.expires_at-c.created_at)) AS ttl,extract(epoch FROM(t.expires_at-t.created_at)) AS csrf_ttl FROM bff_preauth_context c JOIN bff_preauth_csrf t ON t.context_id=c.id",
        );
        assert.equal(Number(rows.rows[0].ttl), 900);
        assert.equal(Number(rows.rows[0].csrf_ttl), 300);
        assert.ok(!JSON.stringify(rows.rows).includes(cookie.split("=")[1]));
        contextId = rows.rows[0].id;
      },
    );
    await t.test(
      "tabs reuse context without sliding cookie; both CSRF tokens remain usable",
      async () => {
        const second = await handler(request(cookie));
        assert.equal(second.status, 200);
        assert.equal(second.headers.get("set-cookie"), null);
        const next = (await second.json()).csrfToken;
        assert.equal(
          (await store.requireCsrf(request(cookie, csrf))).contextId,
          contextId,
        );
        assert.equal(
          (await store.requireCsrf(request(cookie, next))).contextId,
          contextId,
        );
        assert.equal(
          (await pool.query("SELECT count(*) FROM bff_preauth_context")).rows[0]
            .count,
          "1",
        );
      },
    );
    await t.test(
      "foreign/missing CSRF and origins deny; no proof codec accepts by default",
      async () => {
        await assert.rejects(
          () => store.requireCsrf(request(cookie, "A".repeat(43))),
          PreauthError,
        );
        await assert.rejects(
          () => store.requireCsrf(request(undefined, csrf)),
          PreauthError,
        );
        assert.equal(
          (
            await handler(
              new Request(origin + "/api/v1/client-context", {
                headers: { origin: "https://foreign.example.test" },
              }),
            )
          ).status,
          403,
        );
        await assert.rejects(
          () =>
            store.requireOperationProof(request(cookie, csrf), {}, {} as never),
          (e) =>
            e instanceof PreauthError && e.code === "PAYLOAD_PROOF_UNAVAILABLE",
        );
      },
    );
    await t.test(
      "labelled fixture proof codec checks exact binding and current CSRF after verification",
      async () => {
        const ctx = await store.requireCsrf(request(cookie, csrf));
        const expected = {
          version: "SYNTHETIC_TEST_ONLY",
          caller: "urn:gigzlk:test:bff",
          serviceAudience: "urn:gigzlk:test:auth",
          applicationAudience: "MARKETPLACE" as const,
          contextId: ctx.contextId,
          epoch: ctx.epoch,
          operationId: randomUUID(),
          action: "LOGIN",
          method: "POST" as const,
          path: "/api/v1/auth/login",
          payloadCommitment: "synthetic-not-a-wire-proof",
          deadline: ctx.checkedAt + 10000,
        };
        let actual = { ...expected };
        const fixture = new PostgresPreauthContext(pool, {
          ...options,
          proofProtocolVersion: expected.version,
          proofVerifier: {
            verify() {
              return Promise.resolve(actual);
            },
          },
        });
        const req = () =>
          new Request(origin + expected.path, {
            method: "POST",
            headers: { origin, cookie, "x-csrf-token": csrf },
          });
        await fixture.requireOperationProof(req(), {}, expected);
        for (const field of [
          "payloadCommitment",
          "operationId",
          "serviceAudience",
          "contextId",
        ] as const) {
          actual = { ...expected, [field]: "changed" };
          await assert.rejects(
            () => fixture.requireOperationProof(req(), {}, expected),
            PreauthError,
          );
        }
        actual = { ...expected, deadline: ctx.checkedAt - 1 };
        await assert.rejects(
          () => fixture.requireOperationProof(req(), {}, actual),
          PreauthError,
        );
      },
    );
    await t.test(
      "retained capacity denies new tokens but existing CSRF still validates",
      async () => {
        await pool.query("UPDATE bff_preauth_control SET retained_limit=3");
        assert.equal((await handler(request(cookie))).status, 503);
        await store.requireCsrf(request(cookie, csrf));
        await pool.query("UPDATE bff_preauth_control SET retained_limit=100");
      },
    );
    await t.test(
      "unknown cookie never creates replacement context",
      async () => {
        const r = await handler(request("gigzlk-preauth=" + "A".repeat(43)));
        assert.equal(r.status, 401);
        assert.equal(r.headers.get("set-cookie"), null);
      },
    );
    await t.test(
      "lost COMMIT acknowledgement retains rows and sends no cookie",
      async () => {
        let rollback = false;
        const wrapper = {
          async connect() {
            const c = await pool.connect();
            return {
              async query(sql: string, ...args: unknown[]) {
                if (sql === "ROLLBACK") rollback = true;
                const r = await c.query(sql, ...(args as []));
                if (sql === "COMMIT") throw Error("synthetic lost ack");
                return r;
              },
              release: (bad: boolean) => c.release(bad),
            };
          },
        } as unknown as Pool;
        const before = Number(
          (await pool.query("SELECT count(*) FROM bff_preauth_context")).rows[0]
            .count,
        );
        const r = await createPreauthContextHandler(
          new PostgresPreauthContext(wrapper, options),
        )(request());
        assert.equal(r.status, 503);
        assert.equal(r.headers.get("set-cookie"), null);
        assert.equal(rollback, false);
        assert.equal(
          Number(
            (await pool.query("SELECT count(*) FROM bff_preauth_context"))
              .rows[0].count,
          ),
          before + 1,
        );
      },
    );
    await t.test(
      "simultaneous no-cookie requests remain independent, never establish shared login authority",
      async () => {
        const [one, two] = await Promise.all([
          handler(request()),
          handler(request()),
        ]);
        assert.equal(one.status, 200);
        assert.equal(two.status, 200);
        assert.notEqual(
          one.headers.get("set-cookie")!.split(";")[0],
          two.headers.get("set-cookie")!.split(";")[0],
        );
        // There is deliberately no accepting credential endpoint or first-cookie
        // continuity claim. Browser response ordering cannot merge these contexts.
      },
    );
    await t.test(
      "expired context/CSRF denies without extending absolute lifetime",
      async () => {
        await pool.query(
          "WITH stamp AS(SELECT clock_timestamp()::timestamptz(3) t) UPDATE bff_preauth_context SET created_at=t-interval '16 minutes',expires_at=t-interval '1 minute' FROM stamp WHERE id=$1",
          [contextId],
        );
        await assert.rejects(
          () => store.requireCsrf(request(cookie, csrf)),
          PreauthError,
        );
        const r = await handler(request(cookie));
        assert.equal(r.status, 401);
        assert.equal(r.headers.get("set-cookie"), null);
      },
    );
  } finally {
    await pool.end();
  }
});
