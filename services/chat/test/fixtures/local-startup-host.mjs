import assert from "node:assert/strict";
import { Pool } from "pg";
import { randomBytes, randomUUID, generateKeyPairSync } from "node:crypto";
import { createLocalAcceptingBffHost } from "../../../../apps/marketplace/server/auth/local-host.ts";
import { createPhase3Bff } from "../../../../apps/marketplace/server/auth/phase3-composition.ts";
import { createPhase3ProofIssuer } from "../../../../apps/marketplace/server/auth/phase3-proof.ts";
import { signedControlFixture } from "../../../../apps/marketplace/server/auth/local-control-fixture.mjs";
export async function createFixtureHost(env, hooks = {}) {
  if (!/^[a-f0-9]{16}$/.test(env.CHAT_STARTUP_FIXTURE_NONCE ?? ""))
    throw Error("Owned fixture only");
  const u = new URL(env.CHAT_STARTUP_BFF_OWNER_URL);
  if (u.hostname !== "127.0.0.1" || u.pathname !== "/gigzlk_bff_local")
    throw Error("Owned fixture only");
  const owner = new Pool({
    connectionString: u.href,
    max: 2,
    options: "-c search_path=bff_phase3,pg_catalog",
  });
  const pool = new Pool({
    connectionString: env.CHAT_STARTUP_BFF_RUNTIME_URL,
    max: 2,
    connectionTimeoutMillis: 1000,
    query_timeout: 1500,
    options: "-c search_path=pg_catalog,bff_phase3",
  });
  const control = hooks.control ?? signedControlFixture(),
    key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const fixture = (
    await owner.query("SELECT * FROM startup_fixture WHERE nonce=$1", [
      env.CHAT_STARTUP_FIXTURE_NONCE,
    ])
  ).rows[0];
  assert.ok(fixture);
  await owner.query(
    "UPDATE bff_preauth_control SET enabled=true,restore_epoch=$1,retained_limit=1000",
    [control.epoch],
  );
  await owner.query(
    "UPDATE bff_local_control SET enabled=true,restore_epoch=$1,max_records=1000",
    [control.epoch],
  );
  const timer = setInterval(() => control.publish(), 5000);
  timer.unref();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    if (!hooks.control) control.dispose();
    await Promise.all([owner.end(), pool.end()]);
  };
  try {
    const token = randomBytes(32).toString("hex"),
      end = new Date(Date.now() + 3600000);
    const denied = async () => {
      throw Error("Fixture operation unavailable");
    };
    // Actual #355 custody/encryption/cookie confirmation. Native Auth/Contract are
    // explicit fixture providers, not claimed live receiver/signature verification.
    const host = await createLocalAcceptingBffHost({
      pool,
      schema: "bff_phase3",
      role: "local_e2e_bff_runtime",
      restore: control.control,
      restoreAudience: control.audience,
      custodyKeyId: "fixture",
      custodyKey: randomBytes(32),
      callerIssuer: "fixture-bff",
      serviceAudience: "fixture-auth",
      chatServiceId: fixture.service_id,
      settlementMarginMs: 50,
      proofs: createPhase3ProofIssuer({
        commitmentKeyId: "fixture",
        commitmentKey: randomBytes(32),
        signingKey: key.privateKey,
        signingKeyId: "fixture",
        issuer: "fixture-bff",
        subject: "fixture-bff",
        audience: "fixture-auth",
        now: Date.now,
        assertCurrent() {
          control.control.assertRestoreCurrent(control.epoch);
        },
      }),
      assertion: async () => "fixture-server-proof",
      requireReceiver: async () => {},
      ingress: async () => ({ fixture: true }),
      admission: {
        namespace: async () => ({
          namespaceId: randomUUID(),
          epoch: randomUUID(),
        }),
        reserve: async () => ({ authorization: "fixture" }),
        consume: async () => ({
          status: "ADMITTED",
          attemptId: randomUUID(),
          verificationClaim: "fixture",
        }),
        requirePayload: async () => {},
      },
      receivers: {
        register: denied,
        verifyEmail: denied,
        confirmReset: denied,
        requestReset: denied,
        login: async () => ({
          audience: "marketplace",
          sessionId: fixture.session_id,
          accessToken: token,
          accessExpiresAt: end,
          sessionExpiresAt: end,
        }),
        session: async (proof, access) => {
          assert.equal(access, token);
          const row = (
            await owner.query("SELECT * FROM startup_fixture WHERE nonce=$1", [
              env.CHAT_STARTUP_FIXTURE_NONCE,
            ])
          ).rows[0];
          if (row.revoked) throw Error("Fixture authoritative session revoked");
          return {
            status: "ACTIVE",
            audience: "marketplace",
            accountId: fixture.worker_id,
            sessionId: fixture.session_id,
            sessionExpiresAt: end,
          };
        },
      },
    });
    const origin = "https://localhost:18444",
      graph = createPhase3Bff({ enabled: true, origin }, host.bindings);
    const req = (p, method = "GET", cookie = "", body, csrf) =>
      new Request(origin + p, {
        method,
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
          ...(csrf ? { "x-csrf-token": csrf } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const first = await graph.context(req("/api/v1/client-context"));
    assert.equal(first.status, 200);
    const pre = first.headers.get("set-cookie").split(";")[0];
    const confirmed = await graph.context(
      req("/api/v1/client-context", "GET", pre),
    );
    assert.equal(confirmed.status, 200);
    const csrf = (await confirmed.json()).csrfToken;
    const login = await graph.auth(
      req(
        "/api/v1/auth/login",
        "POST",
        pre,
        {
          email: "synthetic@example.test",
          password: "fixture-password-long-enough",
        },
        csrf,
      ),
      "login",
    );
    assert.equal(login.status, 202);
    const cookies = login.headers
      .getSetCookie()
      .map((s) => s.split(";")[0])
      .join("; ");
    const active = await graph.auth(
      req("/api/v1/auth/session", "GET", cookies),
      "session",
    );
    assert.equal(active.status, 200);
    const sessionCookie = cookies
      .split("; ")
      .find((s) => s.startsWith("gigzlk-session="));
    process.send?.({ type: "CHAT_FIXTURE_CONTEXT", cookie: sessionCookie });
    process.on("message", (message) => {
      if (message?.type === "CHAT_FIXTURE_STOP")
        void close().then(
          () => process.exit(0),
          () => process.exit(1),
        );
    });
    return {
      chat: {
        resolveCookie: host.chat.resolveCookie.bind(host.chat),
        async current(...args) {
          await hooks.onCurrent?.();
          return host.chat.current(...args);
        },
      },
      fixtureCookie: sessionCookie,
      async assignment(id, signal) {
        signal.throwIfAborted();
        assert.equal(id, fixture.assignment_id);
        return {
          assignmentId: id,
          workerId: fixture.worker_id,
          publisherId: fixture.publisher_id,
          revision: 1,
          acceptedContractRevision: 1,
          state: "CONTRACT_ACCEPTED",
        };
      },
      close,
    };
  } catch (error) {
    await close();
    process.send?.({ type: "CHAT_FIXTURE_ERROR", message: error.message });
    throw error;
  }
}
