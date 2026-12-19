import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID, generateKeyPairSync } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { localBffPrivileges, requireLocalBffRoles } from "./local-roles.ts";
import { createLocalAcceptingBffHost } from "./local-host.ts";
import { createPhase3Bff } from "./phase3-composition.ts";
import { createPhase3ProofIssuer } from "./phase3-proof.ts";
import { opaqueSelector } from "./local-custody.ts";
import { signedControlFixture } from "./local-control-fixture.mjs";
import type { LocalHostOptions } from "./local-host-contract.ts";
const nonce = process.env.BFF_LOCAL_HOST_ISOLATED_RUN,
  url = process.env.BFF_LOCAL_HOST_TEST_DATABASE_URL;
if (!nonce || !/^[0-9a-f]{16}$/.test(nonce) || !url)
  throw Error("Use disposable local host runner");
const parsed = new URL(url);
if (
  parsed.hostname !== "127.0.0.1" ||
  parsed.pathname !== "/gigzlk_bff_local" ||
  !parsed.port
)
  throw Error("Owned disposable database required");
const env: Record<string, string | undefined> = process.env;
Object.assign(env, {
  NODE_ENV: "development",
  BFF_PHASE3_ENABLED: "true",
  BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
  MARKETPLACE_BFF_ORIGIN: "https://localhost:18444",
});
const origin = "https://localhost:18444",
  owner = new Pool({ connectionString: url, max: 2 }),
  control = signedControlFixture();
const role = "bff_runtime_" + nonce,
  password = randomBytes(24).toString("hex"),
  runtimeUrl = new URL(url);
runtimeUrl.username = role;
runtimeUrl.password = password;
const pool = new Pool({
  connectionString: runtimeUrl.href,
  max: 2,
  connectionTimeoutMillis: 1000,
  query_timeout: 1500,
  options: "-c search_path=pg_catalog,bff_phase3",
});
const setup = async () => {
  await owner.query(
    "CREATE SCHEMA bff_phase3; SET search_path=bff_phase3,pg_catalog",
  );
  for (const file of ["postgres-preauth-context.sql", "local-custody.sql"])
    await owner.query(
      await readFile(new URL("./" + file, import.meta.url), "utf8"),
    );
  await owner.query(
    `CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS; REVOKE ALL ON DATABASE gigzlk_bff_local FROM PUBLIC; REVOKE ALL ON DATABASE postgres FROM PUBLIC; REVOKE ALL ON DATABASE template1 FROM PUBLIC; REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT CONNECT ON DATABASE gigzlk_bff_local TO ${role}; GRANT USAGE ON SCHEMA bff_phase3 TO ${role}`,
  );
  for (const [table, plan] of Object.entries(localBffPrivileges)) {
    await owner.query(`GRANT SELECT ON bff_phase3.${table} TO ${role}`);
    if (plan.insert.length)
      await owner.query(
        `GRANT INSERT(${plan.insert.join(",")}) ON bff_phase3.${table} TO ${role}`,
      );
    if (plan.update.length)
      await owner.query(
        `GRANT UPDATE(${plan.update.join(",")}) ON bff_phase3.${table} TO ${role}`,
      );
  }
  await owner.query(
    "UPDATE bff_preauth_control SET enabled=true,restore_epoch=$1,retained_limit=1000",
    [control.epoch],
  );
  await owner.query(
    "UPDATE bff_local_control SET enabled=true,restore_epoch=$1,max_records=1000",
    [control.epoch],
  );
};
const signed = generateKeyPairSync("rsa", { modulusLength: 2048 });
let sessionCalls = 0,
  loginCalls = 0,
  accountCalls = 0,
  currentAllowed = true,
  receiverAllowed = true,
  revokeAfterSession = false;
const sessions = new Map<string, { id: string; account: string; end: Date }>();
let loginWait: Promise<void> | undefined,
  loginEntered: (() => void) | undefined;
// Receiver/admission doubles are explicit: real PG, real encryption/control/proof,
// real BFF HTTP; not a combined native Auth/role/worker activation experiment.
const options: LocalHostOptions = {
  pool,
  schema: "bff_phase3",
  role,
  restore: control.control,
  restoreAudience: control.audience,
  custodyKeyId: "ephemeral-test",
  custodyKey: randomBytes(32),
  callerIssuer: "local-bff-test",
  serviceAudience: "local-auth-private",
  chatServiceId: "local-chat-test",
  settlementMarginMs: 50,
  proofs: createPhase3ProofIssuer({
    commitmentKeyId: "ephemeral-test",
    commitmentKey: randomBytes(32),
    signingKey: signed.privateKey,
    signingKeyId: "ephemeral-test",
    issuer: "local-bff-test",
    subject: "local-bff-test",
    audience: "local-auth-private",
    now: Date.now,
    assertCurrent() {
      control.control.assertRestoreCurrent(control.epoch);
    },
  }),
  async assertion() {
    return "ephemeral-server-only-assertion";
  },
  async requireReceiver() {
    if (!receiverAllowed) throw Error("Receiver unavailable");
  },
  async ingress() {
    return { fixture: "trusted-ingress" };
  },
  admission: {
    async namespace() {
      return { namespaceId: randomUUID(), epoch: randomUUID() };
    },
    async reserve() {
      return { authorization: "transient-test-authorization" };
    },
    async consume() {
      return {
        status: "ADMITTED",
        attemptId: randomUUID(),
        verificationClaim: "transient-test-verification",
      };
    },
    async requirePayload(binding, envelope) {
      const rows = await owner.query(
        "SELECT state FROM bff_local_operation WHERE operation_id=$1",
        [binding.operationId],
      );
      assert.equal(rows.rows[0]?.state, "RESERVED");
      assert.equal(
        (envelope as { proof: { operationId: string } }).proof.operationId,
        binding.operationId,
      );
    },
  },
  receivers: {
    async register() {
      accountCalls++;
      return { status: "PENDING_VERIFICATION", id: randomUUID() };
    },
    async verifyEmail() {
      accountCalls++;
      return { status: "VERIFIED" };
    },
    async confirmReset() {
      accountCalls++;
      return { status: "PASSWORD_RESET_COMPLETE", resetAt: new Date() };
    },
    async requestReset() {
      accountCalls++;
      return { status: "RESET_REQUEST_ACCEPTED" };
    },
    async login() {
      loginCalls++;
      loginEntered?.();
      if (loginWait) await loginWait;
      const accessToken = "server-only-" + opaqueSelector(),
        id = randomUUID(),
        account = randomUUID(),
        end = new Date(Date.now() + 60000);
      sessions.set(accessToken, { id, account, end });
      return {
        audience: "marketplace",
        sessionId: id,
        accessToken,
        accessExpiresAt: end,
        sessionExpiresAt: end,
      };
    },
    async session(_assertion, token) {
      sessionCalls++;
      const s = sessions.get(token);
      if (!s || !currentAllowed) throw Error("Session revoked");
      if (revokeAfterSession) control.publish({ enabled: false });
      return {
        status: "ACTIVE",
        audience: "marketplace",
        accountId: s.account,
        sessionId: s.id,
        sessionExpiresAt: s.end,
      };
    },
  },
};
const req = (
  path: string,
  method = "GET",
  cookies = "",
  input?: unknown,
  csrf?: string,
) =>
  new Request(origin + path, {
    method,
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      ...(cookies ? { cookie: cookies } : {}),
      ...(input ? { "content-type": "application/json" } : {}),
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
let host: Awaited<ReturnType<typeof createLocalAcceptingBffHost>>,
  graph: ReturnType<typeof createPhase3Bff>;
const bootstrap = async () => {
  const first = await graph.context(req("/api/v1/client-context"));
  assert.equal(first.status, 200);
  const cookie = first.headers.get("set-cookie")!.split(";")[0];
  const confirmed = await graph.context(
    req("/api/v1/client-context", "GET", cookie),
  );
  assert.equal(confirmed.status, 200);
  return { cookie, csrf: (await confirmed.json()).csrfToken as string };
};
const login = async () => {
  const pre = await bootstrap(),
    response = await graph.auth(
      req(
        "/api/v1/auth/login",
        "POST",
        pre.cookie,
        { email: "worker@example.test", password: "test-password-long-enough" },
        pre.csrf,
      ),
      "login",
    );
  assert.equal(response.status, 202);
  const cookies = response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { pre, response, cookies };
};

test("direct restricted LOGIN real PostgreSQL local custody and BFF HTTP", async (t) => {
  try {
    await setup();
    const assertNoCustody = async () => {
      const row = (
        await owner.query(`SELECT
        (SELECT count(*) FROM bff_local_operation)+
        (SELECT count(*) FROM bff_local_receipt)+
        (SELECT count(*) FROM bff_local_csrf)+
        (SELECT count(*) FROM bff_preauth_context)+
        (SELECT count(*) FROM bff_preauth_csrf) AS n`)
      ).rows[0];
      assert.equal(row.n, "0");
      assert.equal(loginCalls, 0);
      assert.equal(accountCalls, 0);
    };
    const assertRoleDenied = async (reason: RegExp) => {
      await assert.rejects(
        requireLocalBffRoles(pool, role, "bff_phase3"),
        reason,
      );
      await assert.rejects(createLocalAcceptingBffHost(options), reason);
      await assertNoCustody();
    };
    await t.test(
      "restricted LOGIN owning an unlisted function denies before custody",
      async () => {
        await owner.query(
          `CREATE FUNCTION bff_phase3.unlisted_owned() RETURNS integer LANGUAGE sql AS 'SELECT 1'; ALTER FUNCTION bff_phase3.unlisted_owned() OWNER TO ${role}`,
        );
        try {
          await assertRoleDenied(/function\/sequence ownership forbidden/);
        } finally {
          await owner.query("DROP FUNCTION bff_phase3.unlisted_owned()");
        }
      },
    );
    await t.test(
      "restricted LOGIN owning an unlisted sequence denies before custody",
      async () => {
        await owner.query(
          `CREATE SEQUENCE bff_phase3.unlisted_owned_sequence; ALTER SEQUENCE bff_phase3.unlisted_owned_sequence OWNER TO ${role}`,
        );
        try {
          await assertRoleDenied(/function\/sequence ownership forbidden/);
        } finally {
          await owner.query("DROP SEQUENCE bff_phase3.unlisted_owned_sequence");
        }
      },
    );
    await owner.query(
      "CREATE FUNCTION bff_phase3.unlisted_definer() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT 1'",
    );
    try {
      await t.test(
        "PUBLIC SECURITY DEFINER EXECUTE denies restricted LOGIN before custody",
        async () => {
          assert.equal(
            (
              await pool.query(
                "SELECT has_function_privilege('bff_phase3.unlisted_definer()','EXECUTE') AS allowed",
              )
            ).rows[0].allowed,
            true,
          );
          await assertRoleDenied(/SECURITY DEFINER execution forbidden/);
        },
      );
      await owner.query(
        "REVOKE EXECUTE ON FUNCTION bff_phase3.unlisted_definer() FROM PUBLIC",
      );
      await t.test(
        "direct SECURITY DEFINER EXECUTE denies restricted LOGIN before custody",
        async () => {
          await owner.query(
            `GRANT EXECUTE ON FUNCTION bff_phase3.unlisted_definer() TO ${role}`,
          );
          try {
            await assertRoleDenied(/SECURITY DEFINER execution forbidden/);
          } finally {
            await owner.query(
              `REVOKE EXECUTE ON FUNCTION bff_phase3.unlisted_definer() FROM ${role}`,
            );
          }
        },
      );
      await t.test(
        "inherited SECURITY DEFINER EXECUTE remains denied by membership guard before custody",
        async () => {
          const helper = "bff_helper_" + nonce;
          await owner.query(
            `CREATE ROLE ${helper} NOLOGIN; GRANT EXECUTE ON FUNCTION bff_phase3.unlisted_definer() TO ${helper}; GRANT ${helper} TO ${role}`,
          );
          try {
            assert.equal(
              (
                await pool.query(
                  "SELECT has_function_privilege('bff_phase3.unlisted_definer()','EXECUTE') AS allowed",
                )
              ).rows[0].allowed,
              true,
            );
            await assertRoleDenied(/Restricted LOGIN evidence denied/);
          } finally {
            await owner.query(
              `REVOKE ${helper} FROM ${role}; REVOKE EXECUTE ON FUNCTION bff_phase3.unlisted_definer() FROM ${helper}; DROP ROLE ${helper}`,
            );
          }
        },
      );
      await t.test(
        "valid restricted LOGIN passes with inaccessible owner SECURITY DEFINER helper",
        async () => {
          assert.equal(
            (
              await pool.query(
                "SELECT has_function_privilege('bff_phase3.unlisted_definer()','EXECUTE') AS allowed",
              )
            ).rows[0].allowed,
            false,
          );
          await requireLocalBffRoles(pool, role, "bff_phase3");
          await createLocalAcceptingBffHost(options);
          await assertNoCustody();
        },
      );
    } finally {
      await owner.query("DROP FUNCTION bff_phase3.unlisted_definer()");
    }
    host = await createLocalAcceptingBffHost(options);
    graph = createPhase3Bff({ enabled: true, origin }, host.bindings);
    await t.test(
      "direct LOGIN succeeds; DDL, owner change, unrelated mutation and SET ROLE owner deny",
      async () => {
        const c = await pool.connect();
        try {
          assert.equal(
            (await c.query("SELECT current_user,session_user")).rows[0]
              .current_user,
            role,
          );
          for (const sql of [
            "CREATE TABLE bff_phase3.forbidden(id int)",
            "ALTER TABLE bff_phase3.bff_local_operation ADD COLUMN forbidden int",
            "DROP TABLE bff_phase3.bff_local_operation",
            "ALTER TABLE bff_phase3.bff_local_operation OWNER TO " + role,
            "UPDATE pg_catalog.pg_database SET datname=datname",
            "SET ROLE postgres",
          ])
            await assert.rejects(c.query(sql), { code: "42501" });
        } finally {
          c.release();
        }
      },
    );
    await t.test(
      "bootstrap confirmation reuses existing context and preserves earlier-tab CSRF",
      async () => {
        const pre = await bootstrap();
        const again = await graph.context(
          req("/api/v1/client-context", "GET", pre.cookie),
        );
        assert.equal(again.status, 200);
        assert.equal(again.headers.get("set-cookie"), null);
        const context = await host.custody.preauth(pre.cookie.split("=")[1]);
        await host.custody.requireCsrf(context, pre.csrf);
      },
    );
    let signedIn: Awaited<ReturnType<typeof login>>;
    await t.test(
      "login persists encrypted access and digest-only cookie receipt before 202",
      async () => {
        signedIn = await login();
        assert.deepEqual(await signedIn.response.json(), {
          code: "SIGN_IN_COOKIE_PENDING",
        });
        for (const c of signedIn.response.headers.getSetCookie()) {
          assert.match(c, /Secure/);
          assert.match(c, /HttpOnly/);
          assert.match(c, /Expires=/);
          assert.doesNotMatch(c, /Max-Age=/);
          assert.match(
            c,
            c.startsWith("__Host-") ? /SameSite=Strict/ : /SameSite=Lax/,
          );
        }
        const row = (
          await owner.query(
            "SELECT o.*,r.session_digest,r.recovery_digest,r.confirmed_at FROM bff_local_operation o JOIN bff_local_receipt r USING(operation_id) WHERE o.state='ACTIVE' ORDER BY o.created_at DESC LIMIT 1",
          )
        ).rows[0];
        assert.ok(Buffer.isBuffer(row.ciphertext));
        assert.equal(row.confirmed_at, null);
        assert.ok(!JSON.stringify(row).includes("server-only-"));
        assert.ok(
          !JSON.stringify(row).includes(
            signedIn.cookies.split("=")[1].split(";")[0],
          ),
        );
      },
    );
    await t.test(
      "unconfirmed session quarantines bootstrap and cannot become Chat identity",
      async () => {
        assert.equal(
          (
            await graph.context(
              req("/api/v1/client-context", "GET", signedIn.cookies),
            )
          ).status,
          503,
        );
        const selector = signedIn.cookies.split("=")[1].split(";")[0];
        await assert.rejects(
          host.chat.resolveCookie(selector, new AbortController().signal),
        );
      },
    );
    await t.test(
      "wrong recovery cookie cannot confirm; exact pair yields AUTHENTICATED and durable receipt",
      async () => {
        const altered = signedIn.cookies.replace(
          /(__Host-gigzlk-recovery=)[^;]+/,
          "$1" + opaqueSelector(),
        );
        assert.equal(
          (
            await graph.auth(
              req("/api/v1/auth/session", "GET", altered),
              "session",
            )
          ).status,
          503,
        );
        const response = await graph.auth(
          req("/api/v1/auth/session", "GET", signedIn.cookies),
          "session",
        );
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { code: "AUTHENTICATED" });
        assert.ok(
          (
            await owner.query(
              "SELECT confirmed_at FROM bff_local_receipt WHERE confirmed_at IS NOT NULL",
            )
          ).rowCount,
        );
      },
    );
    await t.test(
      "authenticated context discloses only CSRF; Chat resolves current native identity",
      async () => {
        const response = await graph.context(
          req("/api/v1/client-context", "GET", signedIn.cookies),
        );
        assert.equal(response.status, 200);
        assert.deepEqual(Object.keys(await response.json()), ["csrfToken"]);
        const signal = new AbortController().signal,
          session = await host.chat.resolveCookie(
            signedIn.cookies.split("=")[1].split(";")[0],
            signal,
          );
        assert.equal(session.serviceId, options.chatServiceId);
        assert.deepEqual(await host.chat.current(session, signal), session);
      },
    );
    await t.test(
      "Auth revocation denies session and Chat disclosure; no replacement login",
      async () => {
        currentAllowed = false;
        try {
          assert.equal(
            (
              await graph.auth(
                req("/api/v1/auth/session", "GET", signedIn.cookies),
                "session",
              )
            ).status,
            503,
          );
          const calls = loginCalls;
          assert.equal(
            (
              await graph.auth(
                req(
                  "/api/v1/auth/login",
                  "POST",
                  signedIn.pre.cookie,
                  {
                    email: "worker@example.test",
                    password: "test-password-long-enough",
                  },
                  signedIn.pre.csrf,
                ),
                "login",
              )
            ).status,
            503,
          );
          assert.equal(loginCalls, calls);
        } finally {
          currentAllowed = true;
        }
      },
    );
    await t.test(
      "register, verify and reset-confirm invoke native receiver contracts with original proof",
      async () => {
        const pre = await bootstrap();
        for (const [action, input] of [
          [
            "REGISTER",
            {
              email: "new@example.test",
              password: "test-password-long-enough",
            },
          ],
          ["VERIFY_EMAIL", { token: "a".repeat(64) }],
          [
            "CONFIRM_PASSWORD_RESET",
            {
              token: "gpr1." + opaqueSelector(),
              newPassword: "new-password-long-enough",
            },
          ],
        ] as const) {
          const response = await graph.account(
            req("/api/v1/auth/register", "POST", pre.cookie, input, pre.csrf),
            action,
          );
          assert.equal(response.status, action === "REGISTER" ? 201 : 200);
        }
        assert.equal(accountCalls, 3);
      },
    );
    await t.test(
      "missing receiver and revoked restore deny before native credential work",
      async () => {
        const pre = await bootstrap(),
          before = accountCalls;
        receiverAllowed = false;
        assert.equal(
          (
            await graph.account(
              req(
                "/api/v1/auth/register",
                "POST",
                pre.cookie,
                {
                  email: "new@example.test",
                  password: "test-password-long-enough",
                },
                pre.csrf,
              ),
              "REGISTER",
            )
          ).status,
          503,
        );
        receiverAllowed = true;
        control.publish({ enabled: false });
        assert.equal(
          (await graph.context(req("/api/v1/client-context"))).status,
          503,
        );
        assert.equal(accountCalls, before);
        control.publish();
      },
    );
    await t.test(
      "CSRF and foreign Origin reject before receiver work; role withdrawal denies bootstrap",
      async () => {
        const pre = await bootstrap(),
          before = accountCalls,
          input = {
            email: "new@example.test",
            password: "test-password-long-enough",
          };
        assert.equal(
          (
            await graph.account(
              req(
                "/api/v1/auth/register",
                "POST",
                pre.cookie,
                input,
                opaqueSelector(),
              ),
              "REGISTER",
            )
          ).status,
          403,
        );
        const foreign = req(
          "/api/v1/auth/register",
          "POST",
          pre.cookie,
          input,
          pre.csrf,
        );
        foreign.headers.set("origin", "https://elsewhere.test");
        assert.equal((await graph.account(foreign, "REGISTER")).status, 403);
        assert.equal(accountCalls, before);
        await owner.query(`REVOKE SELECT ON bff_local_receipt FROM ${role}`);
        try {
          assert.equal(
            (await graph.context(req("/api/v1/client-context"))).status,
            503,
          );
        } finally {
          await owner.query(`GRANT SELECT ON bff_local_receipt TO ${role}`);
        }
      },
    );
    await t.test(
      "lost receipt COMMIT acknowledgement retains original operation and quarantines retry",
      async () => {
        const pre = await bootstrap(),
          connect = pool.connect.bind(pool);
        let fault = false;
        pool.connect = async () => {
          const client = await connect(),
            query = client.query.bind(client);
          return new Proxy(client, {
            get(target, key) {
              if (key === "query")
                return async (...args: unknown[]) => {
                  const result = await Reflect.apply(query, target, args);
                  if (
                    typeof args[0] === "string" &&
                    args[0].startsWith("INSERT INTO bff_local_receipt")
                  )
                    fault = true;
                  if (
                    fault &&
                    args[0] === "COMMIT" &&
                    result.command === "COMMIT"
                  ) {
                    fault = false;
                    throw Error("lost ACK");
                  }
                  return result;
                };
              const value = Reflect.get(target, key);
              return typeof value === "function" ? value.bind(target) : value;
            },
          }) as PoolClient;
        };
        try {
          const response = await graph.auth(
            req(
              "/api/v1/auth/login",
              "POST",
              pre.cookie,
              {
                email: "worker@example.test",
                password: "test-password-long-enough",
              },
              pre.csrf,
            ),
            "login",
          );
          assert.equal(response.status, 503);
          assert.equal(response.headers.get("set-cookie"), null);
        } finally {
          pool.connect = connect;
        }
        const calls = loginCalls;
        assert.equal(
          (
            await graph.context(
              req("/api/v1/client-context", "GET", pre.cookie),
            )
          ).status,
          503,
        );
        assert.equal(
          (
            await graph.auth(
              req(
                "/api/v1/auth/login",
                "POST",
                pre.cookie,
                {
                  email: "worker@example.test",
                  password: "test-password-long-enough",
                },
                pre.csrf,
              ),
              "login",
            )
          ).status,
          503,
        );
        assert.equal(loginCalls, calls);
      },
    );
    await t.test(
      "independent restore revocation after native session IO withholds cookie receipt",
      async () => {
        const pre = await bootstrap();
        revokeAfterSession = true;
        try {
          const response = await graph.auth(
            req(
              "/api/v1/auth/login",
              "POST",
              pre.cookie,
              {
                email: "worker@example.test",
                password: "test-password-long-enough",
              },
              pre.csrf,
            ),
            "login",
          );
          assert.equal(response.status, 503);
          assert.equal(response.headers.get("set-cookie"), null);
        } finally {
          revokeAfterSession = false;
          control.publish();
        }
      },
    );
    await t.test(
      "permit minus settlement margin denies before pool acquisition",
      async () => {
        control.publish({ expiresAt: Date.now() + 20 });
        await assert.rejects(host.custody.preauth(opaqueSelector()));
        control.publish();
      },
    );
    await t.test(
      "logout persists disabling and encrypted deletion without claiming Auth cancellation",
      async () => {
        const response = await graph.context(
            req("/api/v1/client-context", "GET", signedIn.cookies),
          ),
          token = (await response.json()).csrfToken;
        const logout = await graph.auth(
          req(
            "/api/v1/auth/logout",
            "POST",
            signedIn.cookies,
            undefined,
            token,
          ),
          "logout",
        );
        assert.equal(logout.status, 202);
        assert.deepEqual(await logout.json(), {
          code: "BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING",
        });
        assert.ok(
          (
            await owner.query(
              "SELECT 1 FROM bff_local_operation WHERE state='DISABLED' AND ciphertext IS NULL",
            )
          ).rowCount,
        );
        assert.equal(
          (
            await graph.auth(
              req("/api/v1/auth/session", "GET", signedIn.cookies),
              "session",
            )
          ).status,
          503,
        );
        assert.ok(sessionCalls > 0);
      },
    );
    await t.test(
      "late native login after permit timeout cannot activate custody or emit cookies",
      async () => {
        const pre = await bootstrap();
        let release!: () => void;
        loginWait = new Promise<void>((resolve) => {
          release = resolve;
        });
        let entered = false;
        loginEntered = () => {
          entered = true;
        };
        control.publish({ expiresAt: Date.now() + 1500 });
        try {
          const response = await graph.auth(
            req(
              "/api/v1/auth/login",
              "POST",
              pre.cookie,
              {
                email: "worker@example.test",
                password: "test-password-long-enough",
              },
              pre.csrf,
            ),
            "login",
          );
          assert.equal(response.status, 503);
          assert.equal(response.headers.get("set-cookie"), null);
          assert.ok(entered);
          release();
          await new Promise((resolve) => setImmediate(resolve));
          control.publish();
          const context = await host.custody.preauth(pre.cookie.split("=")[1]);
          const row = (
            await owner.query(
              "SELECT state FROM bff_local_operation WHERE context_id=$1",
              [context.contextId],
            )
          ).rows[0];
          assert.equal(row.state, "ASSOCIATED");
          assert.equal(
            (
              await graph.context(
                req("/api/v1/client-context", "GET", pre.cookie),
              )
            ).status,
            503,
          );
        } finally {
          release();
          loginWait = undefined;
          loginEntered = undefined;
          control.publish();
        }
      },
    );
  } finally {
    control.dispose();
    await pool.end();
    await owner.end();
  }
});
