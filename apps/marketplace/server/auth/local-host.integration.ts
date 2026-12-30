import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID, generateKeyPairSync } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { localBffPrivileges, requireLocalBffRoles } from "./local-roles.ts";
import {
  createLocalAcceptingBffHost,
  installLocalAcceptingBffHost,
} from "./local-host.ts";
import { createLocalBffStartup } from "./local-startup.ts";
import { resolve } from "node:path";
import { createServer } from "node:http";
import {
  createServiceBff,
  type BffDependencies,
} from "../../../../packages/bff/http.ts";
import { createInternalClients } from "../../../../packages/bff/internal-http.ts";
import { WireError } from "../../../../packages/bff/service-contracts.ts";
import { verifyNextStartup } from "./local-startup-smoke.ts";
import { createPhase3Bff } from "./phase3-composition.ts";
import { createPhase3ProofIssuer } from "./phase3-proof.ts";
import { opaqueSelector } from "./local-custody.ts";
import { signedControlFixture } from "./local-control-fixture.mjs";
import type { LocalHostOptions } from "./local-host-contract.ts";
import type { LearningReadTicket } from "../upstreams/learning-read-business.ts";
import {dashboardSelection,readDashboard} from '../../lib/dashboard-records.ts';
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
  owner = new Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 5000,
    query_timeout: 10000,
    options: "-c search_path=bff_phase3,pg_catalog",
  }),
  control = signedControlFixture();
const role = "local_e2e_bff_runtime",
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
  for (const file of ["postgres-preauth-context.sql", "local-custody.sql", "learning-invocation.sql"])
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
  // Explicit disposable-only provisioning; normal migration/role packets unchanged.
  await owner.query(`GRANT SELECT,INSERT ON bff_learning_invocation TO ${role}; GRANT UPDATE(delegation_id,delegation_version) ON bff_learning_invocation TO ${role}`);
  await owner.query(
    "UPDATE bff_preauth_control SET enabled=true,restore_epoch=$1,retained_limit=1000",
    [control.epoch],
  );
  await owner.query(
    "UPDATE bff_local_control SET enabled=true,restore_epoch=$1,max_records=1000",
    [control.epoch],
  );
  await new Promise<void>((done) =>
    learningServer.listen(0, "127.0.0.1", done),
  );
  options = {
    ...options,
    learning: {
      upstream: {
        origin:
          "http://127.0.0.1:" +
          (learningServer.address() as { port: number }).port,
        allowDisposableLoopback: true,
        timeoutMs: 1000,
        maxInFlight: 2,
        failureThreshold: 10,
        cooldownMs: 100,
      },
      registration: {
        id: "fixture-learning-registration",
        version: 1,
        issuer: options.callerIssuer,
        subject: options.callerIssuer,
        audience: "fixture-learning-service",
        authAudience: options.serviceAudience,
        callerScope: "marketplace-learning-read-v1",
        restoreEpoch: randomUUID(),
      },
      credentialTimeoutMs: 2000,
      authority: {
        assertCurrent() {
          if (!learningAvailable)
            throw Error("Learning registration unavailable");
        },
        async issue(ticket, secret) {
          const session = sessions.get(secret);
          assert.equal(ticket.learnerId, session?.account);
          assert.equal(ticket.sessionId, session?.id);
          assert.ok(Object.isFrozen(ticket.binding.admission));
          learningIssues++;
          const authorization = "Bearer learning-" + ticket.invocationId;
          learningGrants.set(authorization, ticket);
          return {
            evidence: {
              ticket,
              delegationId: "fixture-learning-delegation",
              delegationVersion: 1,
            },
            credentials: {
              authorization,
              serviceAssertion: "fixture-learning-service-proof",
            },
          };
        },
        requireCurrent(evidence, action) {
          assert.ok(Object.isFrozen(evidence));
          if (learningDisclosureRevoked && action === "DISCLOSE")
            throw new WireError(401);
        },
      },
    },
  };
  // Prime both fixture-only owner connections before permit-sensitive work.
  // Every connection has the same schema; runtime role/pool limits stay intact.
  const owners = await Promise.all([owner.connect(), owner.connect()]);
  try {
    await Promise.all(owners.map((client) => client.query("SELECT 1")));
  } finally {
    owners.forEach((client) => client.release());
  }
  control.publish();
};
const signed = generateKeyPairSync("rsa", { modulusLength: 2048 });
let sessionCalls = 0,
  loginCalls = 0,
  accountCalls = 0,
  currentAllowed = true,
  receiverAllowed = true,
  revokeAfterSession = false;
const sessions = new Map<string, { id: string; account: string; end: Date }>();
let businessDependencies: BffDependencies | undefined;
const learningCourse = randomUUID(),
  learningGrants = new Map<string, LearningReadTicket>();
let learningIssues = 0,
  learningCalls = 0,
  learningAvailable = true,
  learningDisclosureRevoked = false,
  learningStatus = 200,
  learningForeign = false,
  learningAfterRead: () => void | Promise<void> = () => {};
const learningHeaders: Record<string, unknown>[] = [];
const learningServer = createServer(async (request, response) => {
  learningCalls++;
  learningHeaders.push({ ...request.headers });
  const ticket = learningGrants.get(request.headers.authorization ?? "");
  response.setHeader("content-type", "application/json");
  response.statusCode = learningStatus;
  await learningAfterRead();
  response.end(
    JSON.stringify(
      learningStatus !== 200
        ? {
            code:
              learningStatus === 401 ? "SESSION_INVALID" : "DOMAIN_UNAVAILABLE",
          }
        : request.url?.endsWith("/progress")
          ? {
              courseId: learningCourse,
              learnerId: learningForeign ? randomUUID() : ticket?.learnerId,
              revision: 2,
              status: "IN_PROGRESS",
              acknowledgedLessons: [randomUUID()],
              evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
              private: "hidden",
            }
          : {
              id: learningCourse,
              state: "PUBLISHED",
              revision: 1,
              title: "Learning fixture",
              lessons: [
                {
                  id: randomUUID(),
                  body: "private lesson",
                  answerKey: "private answer",
                },
              ],
              private: "hidden",
            },
    ),
  );
});
let loginWait: Promise<void> | undefined,
  loginEntered: (() => void) | undefined;
// Receiver/admission doubles are explicit: real PG, real encryption/control/proof,
// real BFF HTTP; not a combined native Auth/role/worker activation experiment.
let options: LocalHostOptions = {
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
  async business() {
    if (!businessDependencies) throw Error("Business unavailable");
    return businessDependencies;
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
    const startupEnv = {
      ...process.env,
      BFF_PHASE3_HOST_MODULE: resolve("operator-fixture.cjs"),
    };
    const startup = (candidate: LocalHostOptions = options) =>
      createLocalBffStartup(
        {
          async load() {
            return { createLocalBffOptions: () => candidate };
          },
          install: installLocalAcceptingBffHost,
        },
        () => startupEnv,
      );
    await t.test(
      "normal startup rejects revoked protected control before publishing bindings",
      async () => {
        control.publish({ enabled: false });
        try {
          await assert.rejects(startup()(), /startup unavailable/);
          await assertNoCustody();
        } finally {
          control.publish();
        }
      },
    );
    await t.test(
      "normal startup rejects disabled or wrong-epoch BFF/preauth control rows",
      async () => {
        for (const table of ["bff_local_control", "bff_preauth_control"]) {
          for (const change of [
            "enabled=false",
            `restore_epoch='${randomUUID()}'::uuid`,
          ]) {
            await owner.query(`UPDATE ${table} SET ${change} WHERE id=1`);
            try {
              await assert.rejects(startup()(), /startup unavailable/);
              await assertNoCustody();
            } finally {
              await owner.query(
                `UPDATE ${table} SET enabled=true,restore_epoch=$1 WHERE id=1`,
                [control.epoch],
              );
            }
          }
        }
      },
    );
    await t.test(
      "normal startup rejects missing control rows without recreating them",
      async () => {
        for (const table of ["bff_local_control", "bff_preauth_control"]) {
          const original = (
            await owner.query(`SELECT * FROM ${table} WHERE id=1`)
          ).rows[0];
          await owner.query(`DELETE FROM ${table} WHERE id=1`);
          try {
            await assert.rejects(startup()(), /startup unavailable/);
            assert.equal(
              (await owner.query(`SELECT * FROM ${table} WHERE id=1`)).rowCount,
              0,
            );
            await assertNoCustody();
          } finally {
            await owner.query(
              `INSERT INTO ${table} SELECT * FROM json_populate_record(NULL::${table},$1::json)`,
              [JSON.stringify(original)],
            );
          }
        }
      },
    );
    await t.test(
      "normal startup rejects owner-authenticated pool despite configured restricted role",
      async () => {
        const unsafe = new Pool({
          connectionString: url,
          max: 2,
          connectionTimeoutMillis: 1000,
          query_timeout: 1500,
          options: "-c search_path=pg_catalog,bff_phase3",
        });
        try {
          await assert.rejects(
            startup({ ...options, pool: unsafe })(),
            /startup unavailable/,
          );
          await assertNoCustody();
        } finally {
          await unsafe.end();
        }
      },
    );
    await t.test(
      "normal startup installs exact restricted bindings and shares them across route bundles",
      async () => {
        const start = startup();
        host = (await start())!;
        assert.equal(await start(), host);
        assert.equal(host.bindings.preauthPool, pool);
        const second = (await import(
          new URL("./phase3-composition.ts?route-bundle", import.meta.url).href
        )) as typeof import("./phase3-composition.ts");
        const graph = second.phase3Bff(),
          first = await graph.context(req("/api/v1/client-context"));
        assert.equal(first.status, 200);
        const cookie = first.headers.get("set-cookie")!.split(";")[0];
        assert.equal(
          (await graph.context(req("/api/v1/client-context", "GET", cookie)))
            .status,
          200,
        );
      },
    );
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
    await t.test('configured profile facts use current native account and retain encrypted custody fencing',async()=>{
      let enabled=true,profileAccount='';const profileHost=await createLocalAcceptingBffHost({...options,profileFacts:{assertCurrent(){if(!enabled)throw Error('Profile grant unavailable');},async read(accountId,signal){assert.equal(signal.aborted,false);if(!enabled)throw Error('Private User failure');profileAccount=accountId;return {version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:2},{kind:'PUBLISHER',revision:3}]};}}});
      const profileGraph=createPhase3Bff({enabled:true,origin},profileHost.bindings);
      const response=await profileGraph.auth(req('/api/v1/auth/session','GET',signedIn.cookies),'session');assert.equal(response.status,200);assert.deepEqual(await response.json(),{code:'AUTHENTICATED',profileFacts:{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:2},{kind:'PUBLISHER',revision:3}]}});assert.match(profileAccount,/^[0-9a-f-]{36}$/);
      enabled=false;const denied=await profileGraph.auth(req('/api/v1/auth/session','GET',signedIn.cookies),'session');assert.equal(denied.status,503);assert.deepEqual(await denied.json(),{code:'AUTH_UNAVAILABLE'});
    });
    await t.test('dashboard host translates only native authoritative session rejection to re-authentication',async()=>{
      const nativeFault=(code='SESSION_INVALID',status=401)=>Object.assign(new Error('Private native detail'),{getStatus:()=>status,getResponse:()=>({code,message:'Private native detail'})});
      let mode='',nativeChecks=0,nativeReads=0;
      const server=createServer((_request,response)=>{nativeReads++;response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify({items:[],nextCursor:null}));});
      await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
      try{
        const host=await createLocalAcceptingBffHost({...options,
          async assertion(){if(mode==='assertion')throw nativeFault();return options.assertion();},
          async requireReceiver(action){if(mode==='receiver-authority')throw nativeFault();return options.requireReceiver(action);},
          receivers:{...options.receivers,async session(...args){nativeChecks++;
            if(mode==='expired'||mode==='revoked'||mode==='final-session'&&nativeChecks===3)throw nativeFault();
            if(mode==='service-proof')throw nativeFault('SERVICE_AUTH_INVALID');
            if(mode==='service-permission')throw nativeFault('SERVICE_ACCESS_DENIED',403);
            if(mode==='storage')throw nativeFault('AUTH_UNAVAILABLE',503);
            if(mode==='wrong-status')throw nativeFault('SESSION_INVALID',403);
            if(mode==='unexpected')throw Object.assign(new Error('Private unexpected detail'),{status:401,code:'SESSION_INVALID'});
            if(mode==='untyped')throw {getStatus:()=>401,getResponse:()=>({code:'SESSION_INVALID'})};
            return options.receivers.session(...args);
          }},
          dashboardRecords:{origin:'http://127.0.0.1:'+(server.address() as {port:number}).port,allowDisposableLoopback:true,maxInFlight:1,authority:{
            assertCurrent(){if(mode==='record-authority')throw nativeFault();},
            async authorize(ticket){return {ticket,grantId:randomUUID(),grantVersion:1};},requireCurrent(){},async requireAssociation(){},async requireDisclosure(){},
          }},
        });
        const graph=createPhase3Bff({enabled:true,origin},host.bindings),path='/api/v1/applications/me';
        for(mode of ['expired','revoked','final-session','service-proof','service-permission','storage','wrong-status','unexpected','untyped','assertion','receiver-authority','record-authority','custody']){
          control.publish();nativeChecks=0;nativeReads=0;
          const custodyFault=mode==='custody'?t.mock.method(host.custody,'selected',async()=>{throw nativeFault();}):undefined;
          try{
            const response=await graph.dashboard(req(path,'GET',signedIn.cookies)),expected=['expired','revoked','final-session'].includes(mode)?401:503;
            assert.equal(response.status,expected,mode);assert.deepEqual(await response.clone().json(),expected===401?{code:'SESSION_INVALID'}:{code:'AUTH_UNAVAILABLE',recovery:'PENDING'});
            assert.equal(response.headers.get('cache-control'),'no-store');
            const result=await readDashboard(dashboardSelection(new URL(origin+path)),new AbortController().signal,async()=>response);
            assert.deepEqual(result,{kind:expected===401?'unauthorized':'unavailable'},mode);
            assert.equal(nativeReads,mode==='final-session'?1:0,mode);
            assert.equal(nativeChecks,mode==='final-session'?3:['assertion','receiver-authority','record-authority','custody'].includes(mode)?0:1,mode);
          }finally{custodyFault?.mock.restore();}
        }
      }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
    });
    if (process.env.PROFILE_FACTS_NATIVE_INTEGRATION === 'true') {
      await t.test('joint native Auth/User profile-facts host binding', async (native) => {
        const { nativeProfileFactsIntegration } = await import('./profile-facts-native.integration.ts');
        await nativeProfileFactsIntegration(native, options);
      });
    }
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
      "startup business binding serves protected unfiltered search and preserves metadata denial",
      async () => {
        let upstreamCode: string | undefined,
          calls = 0;
        const upstream = createServer((request, response) => {
          calls++;
          const query = new URL(request.url!, "http://fixture").searchParams;
          const metadata = ["category", "location", "shiftType"].some((key) =>
            query.has(key),
          );
          response.setHeader("Content-Type", "application/json");
          response.statusCode = metadata ? 503 : 200;
          upstreamCode = metadata ? "JOB_FILTER_NOT_AVAILABLE" : undefined;
          response.end(
            JSON.stringify(
              metadata
                ? { code: upstreamCode }
                : { items: [], nextCursor: null },
            ),
          );
        });
        await new Promise<void>((resolve) =>
          upstream.listen(0, "127.0.0.1", resolve),
        );
        const clients = createInternalClients({
          marketplace: {
            origin:
              "http://127.0.0.1:" +
              (upstream.address() as { port: number }).port,
            allowDisposableLoopback: true,
            timeoutMs: 1000,
            maxInFlight: 2,
            failureThreshold: 5,
            cooldownMs: 1000,
          },
        });
        const signal = new AbortController().signal,
          selector = signedIn.cookies.split("=")[1].split(";")[0];
        const session = await host.chat.resolveCookie(selector, signal);
        businessDependencies = {
          origin,
          audience: "MARKETPLACE",
          timeoutMs: 2000,
          clients,
          assertReady: host.custody.assertCurrent,
          authority: {
            async resolve(request, audience) {
              if (
                audience !== "MARKETPLACE" ||
                request.headers.get("cookie") !== signedIn.cookies
              )
                throw new WireError(401);
              const current = await host.chat.resolveCookie(selector, signal);
              return { contextId: current.bindingId!, audience };
            },
            async requireCsrf() {
              throw Error("No writes");
            },
            async csrfToken() {
              throw Error("No context bypass");
            },
            async credentials(context, operation) {
              if (
                context.contextId !== session.bindingId ||
                operation !== "jobs.list"
              )
                throw new WireError(403);
              return { authorization: "Bearer fixture-only" };
            },
            async requireDisclosure(context) {
              if (context.contextId !== session.bindingId)
                throw new WireError(403);
              await host.chat.current(session, signal);
            },
            async beginMutation() {
              throw Error("No writes");
            },
          },
        };
        try {
          const bff = createServiceBff(await graph.business());
          const response = await bff(
            req("/api/v1/jobs?sort=id_asc", "GET", signedIn.cookies),
            ["jobs"],
          );
          assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), {
            items: [],
            nextCursor: null,
          });
          for (const query of [
            "category=EVENTS",
            "location=LK-11",
            "shiftType=NIGHT",
          ]) {
            const denied = await bff(
              req("/api/v1/jobs?sort=id_asc&" + query, "GET", signedIn.cookies),
              ["jobs"],
            );
            assert.equal(denied.status, 503);
            assert.equal(upstreamCode, "JOB_FILTER_NOT_AVAILABLE");
            assert.deepEqual(await denied.json(), {
              code: "JOB_FILTER_NOT_AVAILABLE",
            });
          }
          assert.equal(
            (await bff(req("/api/v1/jobs?sort=id_asc"), ["jobs"])).status,
            401,
          );
          assert.equal(calls, 4);
        } finally {
          businessDependencies = undefined;
          upstream.closeAllConnections();
          await new Promise<void>((resolve) => upstream.close(() => resolve()));
        }
      },
    );
    await t.test(
      "Learning read vertical through the actual catch-all and reviewed business composition",
      async (t) => {
        const { GET } = await import("../../app/api/v1/[...segments]/route.ts");
        const denied = async (): Promise<never> => {
          throw Error("No unrelated domain authority");
        };
        businessDependencies = {
          origin,
          audience: "MARKETPLACE",
          timeoutMs: 5000,
          assertReady: host.custody.assertCurrent,
          clients: createInternalClients({}),
          authority: {
            resolve: denied,
            requireCsrf: denied,
            csrfToken: denied,
            credentials: denied,
            requireDisclosure: denied,
            beginMutation: denied,
          },
        };
        const get = (cookies = signedIn.cookies, suffix = "", query = "") =>
          GET(
            req(
              "/api/v1/learning/courses/" + learningCourse + suffix + query,
              "GET",
              cookies,
            ),
            {
              params: Promise.resolve({
                segments: [
                  "learning",
                  "courses",
                  learningCourse,
                  ...(suffix ? ["progress"] : []),
                ],
              }),
            },
          );
        try {
          await t.test(
            "confirmed PostgreSQL custody authorizes only safe course/progress DomainSummary",
            async () => {
              control.publish();
              const course = await get();
              assert.equal(course.status, 200);
              assert.deepEqual(await course.json(), {
                id: learningCourse,
                state: "PUBLISHED",
                revision: "1",
                title: "Learning fixture",
                count: 1,
                evidence: "COURSE_CATALOG_ONLY",
              });
              const progress = await get(signedIn.cookies, "/progress");
              assert.equal(progress.status, 200);
              assert.deepEqual(await progress.json(), {
                id: learningCourse,
                state: "IN_PROGRESS",
                revision: "2",
                count: 1,
                evidence: "SELF_REPORTED_LESSON_ACKNOWLEDGEMENT",
              });
              for (const headers of learningHeaders) {
                assert.equal(headers.cookie, undefined);
                assert.equal(headers["x-learner-id"], undefined);
                assert.equal(headers["x-role"], undefined);
              }
              const tickets=[...learningGrants.values()];
              const ticket=tickets[tickets.length-1];
              const retained=await host.custody.learningInvocation(ticket);
              assert.ok(retained);
              const resolved=await host.learning.readCustody(retained,new AbortController().signal);
              assert.equal(resolved.learnerId,ticket.learnerId);
              assert.equal(resolved.sessionId,ticket.sessionId);
              const cancelled=new AbortController();cancelled.abort();const nativeBefore=sessionCalls;
              await assert.rejects(host.learning.readCustody(retained,cancelled.signal));
              assert.equal(sessionCalls,nativeBefore);
              await assert.rejects(host.custody.reserveLearningInvocation(ticket),/retained/);
              await assert.rejects(host.custody.learningInvocation({...ticket,learnerId:randomUUID()}));
              assert.equal((await owner.query("SELECT count(*)::int AS n FROM bff_learning_invocation WHERE delegation_id IS NOT NULL")).rows[0].n,tickets.length);
              const stored=JSON.stringify((await owner.query("SELECT ticket,delegation_id,delegation_version FROM bff_learning_invocation")).rows);
              assert.equal(stored.includes(resolved.accessToken),false);
            },
          );
          await t.test(
            "separate encrypted sessions bind distinct learners; foreign learner selectors/echoes deny",
            async () => {
              control.publish();
              const second = await login();
              assert.equal(
                (
                  await graph.auth(
                    req("/api/v1/auth/session", "GET", second.cookies),
                    "session",
                  )
                ).status,
                200,
              );
              const before = learningIssues;
              assert.equal(
                (await get(second.cookies, "/progress")).status,
                200,
              );
              assert.equal(learningIssues, before + 1);
              const learnerIds = [...learningGrants.values()].map(
                (ticket) => ticket.learnerId,
              );
              assert.equal(new Set(learnerIds).size, 2);
              const calls = learningCalls;
              assert.equal(
                (
                  await get(
                    signedIn.cookies,
                    "/progress",
                    "?learnerId=" + randomUUID(),
                  )
                ).status,
                400,
              );
              assert.equal(learningCalls, calls);
              learningForeign = true;
              try {
                assert.equal(
                  (await get(signedIn.cookies, "/progress")).status,
                  503,
                );
              } finally {
                learningForeign = false;
              }
            },
          );
          await t.test("Learning reservation COMMIT lost acknowledgement retains original SQL receipt and forbids re-issuance",async()=>{
            control.publish();
            const original=[...learningGrants.values()].at(-1)!;
            const ticket={...original,invocationId:randomBytes(16).toString('hex')};
            const connect=pool.connect.bind(pool);
            pool.connect=(async()=>{
              const c=await connect(),query=c.query.bind(c);
              let inserted=false;
              c.query=(async(...args:unknown[])=>{
                const result=await (query as (...args:unknown[])=>Promise<unknown>)(...args);
                if(typeof args[0]==='string' && args[0].startsWith('INSERT INTO bff_learning_invocation')) inserted=true;
                if(args[0]==='COMMIT' && inserted) throw Error('Injected lost COMMIT acknowledgement');
                return result;
              }) as typeof c.query;
              return c;
            }) as typeof pool.connect;
            try {await assert.rejects(host.custody.reserveLearningInvocation(ticket),/lost COMMIT/);}
            finally {pool.connect=connect;}
            assert.equal((await owner.query("SELECT count(*)::int AS n FROM bff_learning_invocation WHERE invocation_id=$1",[ticket.invocationId])).rows[0].n,1);
            assert.equal(await host.custody.learningInvocation(ticket),undefined);
            assert.throws(()=>host.custody.assertLearningCurrent(ticket));
            await assert.rejects(host.custody.reserveLearningInvocation(ticket));
          });
          await t.test("missing Learning receipt provisioning denies before issuer dispatch",async()=>{
            control.publish();
            const before=learningIssues;
            await owner.query("ALTER TABLE bff_learning_invocation RENAME TO bff_learning_invocation_unavailable");
            try {
              const response=await get();
              assert.equal(response.status,503);
              assert.deepEqual(await response.json(),{code:'AUTH_UNAVAILABLE',recovery:'PENDING'});
              assert.equal(learningIssues,before);
            } finally {await owner.query("ALTER TABLE bff_learning_invocation_unavailable RENAME TO bff_learning_invocation");}
          });
          await t.test("authoritative native session revocation fences retained Learning custody immediately",async()=>{
            control.publish();
            const ticket=[...learningGrants.values()].at(-1)!,retained=await host.custody.learningInvocation(ticket);
            assert.ok(retained);
            const revoked=await createLocalAcceptingBffHost({...options,receivers:{...options.receivers,async session(){throw Object.assign(Error('native session rejection'),{getStatus:()=>401,getResponse:()=>({code:'SESSION_INVALID'})});}}});
            await assert.rejects(revoked.learning.readCustody(retained,new AbortController().signal));
            assert.throws(()=>revoked.custody.assertLearningCurrent(ticket));
            await assert.rejects(revoked.custody.learningSelected(ticket));
          });
          await t.test(
            "unauthenticated/revoked sessions and missing independent Learning authority never issue credentials",
            async () => {
              control.publish();
              const before = learningIssues;
              assert.equal((await get("")).status, 503);
              currentAllowed = false;
              try {
                assert.equal((await get()).status, 503);
              } finally {
                currentAllowed = true;
              }
              learningAvailable = false;
              try {
                assert.equal((await get()).status, 503);
              } finally {
                learningAvailable = true;
              }
              assert.equal(learningIssues, before);
            },
          );
          await t.test(
            "unprovisioned/unavailable Learning and genuine upstream session failures stay recovery-pending",
            async () => {
              control.publish();
              for (const status of [503, 500, 401]) {
                learningStatus = status;
                const response = await get(signedIn.cookies, "/progress");
                assert.equal(response.status, 503);
                assert.deepEqual(await response.json(), {
                  code: "AUTH_UNAVAILABLE",
                  recovery: "PENDING",
                });
              }
              learningStatus = 200;
            },
          );
          await t.test(
            "post-upstream session or independent disclosure revocation withholds the summary",
            async () => {
              for (const type of ["session", "delegation"]) {
                control.publish();
                learningAfterRead = () => {
                  if (type === "session") currentAllowed = false;
                  else learningDisclosureRevoked = true;
                };
                try {
                  assert.equal((await get()).status, 503);
                } finally {
                  learningAfterRead = () => {};
                  currentAllowed = true;
                  learningDisclosureRevoked = false;
                }
              }
            },
          );
          await t.test("logout during a Learning response immediately fences disclosure and encrypted receiving custody",async()=>{
            control.publish();
            const reader=await login();
            await graph.auth(req("/api/v1/auth/session","GET",reader.cookies),"session");
            const context=await graph.context(req("/api/v1/client-context","GET",reader.cookies));
            const csrf=(await context.json()).csrfToken;
            let loggedOut:Promise<Response>|undefined;
            learningAfterRead=async()=>{loggedOut=graph.auth(req("/api/v1/auth/logout","POST",reader.cookies,undefined,csrf),"logout");await loggedOut;};
            try {
              assert.equal((await get(reader.cookies)).status,503);
              assert.equal((await loggedOut!).status,202);
              const ticket=[...learningGrants.values()].at(-1)!;
              assert.throws(()=>host.custody.assertLearningCurrent(ticket));
              await assert.rejects(host.custody.learningSelected(ticket));
              const calls=learningCalls;
              assert.equal((await get(reader.cookies)).status,503);
              assert.equal(learningCalls,calls);
            } finally {learningAfterRead=()=>{};}
          });
        } finally {
          businessDependencies = undefined;
          learningStatus = 200;
          learningAvailable = true;
          learningForeign = false;
          learningAfterRead = () => {};
          currentAllowed = true;
          learningDisclosureRevoked = false;
        }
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
    await t.test(
      "real Next development entry point denies by default and awaits opt-in PostgreSQL bootstrap",
      async () => {
        await verifyNextStartup(runtimeUrl.href, control.epoch, nonce);
      },
    );
  } finally {
    if (learningServer.listening) {
      learningServer.closeAllConnections();
      await new Promise<void>((done) => learningServer.close(() => done()));
    }
    control.dispose();
    await pool.end();
    await owner.end();
  }
});
