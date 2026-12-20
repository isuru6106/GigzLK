const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process"),
  { once } = require("node:events"),
  { randomUUID } = require("node:crypto"),
  { resolve } = require("node:path"),
  { Pool } = require("pg"),
  { io } = require("socket.io-client");
const nonce = process.env.CHAT_STARTUP_FIXTURE_NONCE;
if (!/^[a-f0-9]{16}$/.test(nonce ?? ""))
  throw Error("Use dedicated owned startup fixture");
const ownerURL = new URL(process.env.CHAT_STARTUP_OWNER_URL);
assert.equal(ownerURL.hostname, "127.0.0.1");
assert.equal(ownerURL.pathname, "/gigzlk_chat");
const owner = new Pool({ connectionString: ownerURL.href }),
  bff = new Pool({
    connectionString: process.env.CHAT_STARTUP_BFF_OWNER_URL,
    options: "-c search_path=bff_phase3,pg_catalog",
  });
const worker = randomUUID(),
  publisher = randomUUID(),
  session = randomUUID(),
  assignment = randomUUID(),
  conversation = randomUUID(),
  service = "startup-fixture-chat";
const origin = "https://localhost:18444";
const common = {
  ...process.env,
  NODE_ENV: "development",
  HOST: "127.0.0.1",
  PORT: "3015",
  DATABASE_URL: process.env.CHAT_STARTUP_RUNTIME_URL,
  CHAT_REDIS_URL: process.env.CHAT_TEST_REDIS_URL,
  CHAT_LOCAL_BINDINGS: "LOCAL_E2E_V1",
  CHAT_LOCAL_EPOCH: process.env.LOCAL_TEST_EPOCH,
  CHAT_AUTHORITY_DATABASE_URL: process.env.CHAT_STARTUP_AUTHORITY_URL,
  CHAT_ACCEPTING_COMPOSITION: "true",
  CHAT_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
  CHAT_BROWSER_ORIGIN: origin,
  CHAT_SOCKET_ORIGINS: origin,
  CHAT_SESSION_COOKIE_NAME: "gigzlk-session",
  CHAT_REDACTION_RELAY_ENABLED: "false",
  CHAT_LOCAL_HOST_MODULE: resolve("test/fixtures/local-startup-host.js"),
  BFF_PHASE3_ENABLED: "true",
  BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
  MARKETPLACE_BFF_ORIGIN: origin,
};
async function start(patch = {}, needContext = false) {
  const child = spawn(
    process.execPath,
    ["--conditions=react-server", "dist/main.js"],
    {
      env: { ...common, ...patch },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      windowsHide: true,
    },
  );
  let context, error;
  child.on("message", (m) => {
    if (m?.type === "CHAT_FIXTURE_CONTEXT") context = m;
    if (m?.type === "CHAT_FIXTURE_ERROR") error = m.message;
  });
  try {
    const deadline = Date.now() + 20000;
    for (;;) {
      if (child.exitCode !== null)
        throw Error("Owned Chat exited during startup");
      if (error) throw Error("Fixture host: " + error);
      if (Date.now() > deadline)
        throw Error("Owned Chat startup/context timed out");
      try {
        if (
          (!needContext || context) &&
          (await fetch("http://127.0.0.1:3015/health/ready")).status === 200
        )
          break;
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    return { child, context };
  } catch (e) {
    child.kill();
    throw e;
  }
}
async function stop(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, "exit");
  child.send?.({ type: "CHAT_FIXTURE_STOP" });
  const timer = setTimeout(() => child.kill(), 1500);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}
function socket(cookie, source = origin) {
  return io("http://127.0.0.1:3015", {
    autoConnect: false,
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
    extraHeaders: { Origin: source, ...(cookie ? { Cookie: cookie } : {}) },
  });
}
async function connect(cookie, source) {
  const s = socket(cookie, source);
  try {
    const pending = Promise.race([
      once(s, "connect").then(() => true),
      once(s, "connect_error").then(() => false),
      new Promise((_, reject) => {
        const t = setTimeout(
          () => reject(Error("Socket admission timeout")),
          4000,
        );
        t.unref();
      }),
    ]);
    s.connect();
    return { socket: s, accepted: await pending };
  } catch (e) {
    s.close();
    throw e;
  }
}
const count = async () =>
  Number(
    (
      await owner.query(
        "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
        [conversation],
      )
    ).rows[0].count,
  );
test("packaged local Chat startup attaches real #355 custody/session resolvers with restricted #352/#356 LOGINs", async (t) => {
  try {
    await owner.query(
      "INSERT INTO chat_local_control(id,enabled,epoch) VALUES(1,true,$1) ON CONFLICT(id) DO UPDATE SET enabled=true,epoch=EXCLUDED.epoch",
      [common.CHAT_LOCAL_EPOCH],
    );
    await owner.query(
      "INSERT INTO chat_local_session_grant(session_id,account_id,service_id,revision,expires_at) VALUES($1,$2,$3,1,clock_timestamp()+interval '1 hour')",
      [session, worker, service],
    );
    for (const action of ["OPEN", "HISTORY", "SEND"])
      await owner.query(
        "INSERT INTO chat_local_assignment_grant(assignment_id,account_id,action,worker_id,publisher_id,contract_revision,revision,expires_at) VALUES($1,$2,$3,$2,$4,1,1,clock_timestamp()+interval '1 hour')",
        [assignment, worker, action, publisher],
      );
    await owner.query(
      "INSERT INTO chat_conversation(id,assignment_id,worker_id,publisher_id) VALUES($1,$2,$3,$4)",
      [conversation, assignment, worker, publisher],
    );
    await bff.query(
      "INSERT INTO startup_fixture(nonce,worker_id,publisher_id,session_id,assignment_id,service_id) VALUES($1,$2,$3,$4,$5,$6)",
      [nonce, worker, publisher, session, assignment, service],
    );
    await t.test(
      "default, missing module and invalid cookie configuration retain denied startup",
      async () => {
        for (const patch of [
          { CHAT_ACCEPTING_COMPOSITION: "false" },
          { CHAT_LOCAL_HOST_MODULE: "" },
          { CHAT_LOCAL_HOST_MODULE: resolve("build/missing-local-host.js") },
          { CHAT_SESSION_COOKIE_NAME: "gigzlk-preauth" },
        ]) {
          const run = await start(patch);
          try {
            const c = await connect("gigzlk-session=" + "a".repeat(43));
            assert.equal(c.accepted, false);
            c.socket.close();
            assert.equal(await count(), 0);
          } finally {
            await stop(run.child);
          }
        }
      },
    );
    const run = await start({}, true);
    try {
      await t.test(
        "accepting startup confirms real BFF custody, joins, sends and recovers history",
        async () => {
          const c = await connect(run.context.cookie);
          try {
            assert.equal(c.accepted, true);
            assert.equal(
              (
                await c.socket
                  .timeout(5000)
                  .emitWithAck("chat:join", { conversationId: conversation })
              ).ok,
              true,
            );
            const started = performance.now();
            const sent = await c.socket
              .timeout(5000)
              .emitWithAck("chat:message", {
                conversationId: conversation,
                requestId: randomUUID(),
                text: "Synthetic startup message",
              });
            assert.equal(sent.ok, true);
            assert.ok(
              performance.now() - started < 4000,
              "SEND must fit comfortably below the browser 5s budget",
            );
            t.diagnostic(
              "Real BFF resolver send round trip: " +
                Math.round(performance.now() - started) +
                "ms",
            );
            assert.equal(await count(), 1);
            const history = await fetch(
              "http://127.0.0.1:3015/internal/v1/chat/conversations/" +
                conversation +
                "/messages?after=0",
              { headers: { Origin: origin, Cookie: run.context.cookie } },
            );
            assert.equal(history.status, 200);
            const recovered = await history.json();
            assert.equal(recovered.length, 1);
            assert.equal(recovered[0].body, "Synthetic startup message");
          } finally {
            c.socket.close();
          }
        },
      );
      await t.test(
        "foreign origin and unauthenticated/foreign cookies are rejected without writes",
        async () => {
          const before = await count();
          for (const [cookie, source] of [
            [run.context.cookie, "https://foreign.invalid"],
            [undefined, origin],
            ["gigzlk-session=" + "b".repeat(43), origin],
          ]) {
            const c = await connect(cookie, source);
            assert.equal(c.accepted, false);
            c.socket.close();
          }
          assert.equal(await count(), before);
        },
      );
      for (const state of ["revoked", "expired"])
        await t.test(
          state + " SEND grant denies with zero new messages",
          async () => {
            const before = await count(),
              c = await connect(run.context.cookie);
            try {
              assert.equal(c.accepted, true);
              assert.equal(
                (
                  await c.socket
                    .timeout(5000)
                    .emitWithAck("chat:join", { conversationId: conversation })
                ).ok,
                true,
              );
              await owner.query(
                state === "revoked"
                  ? "UPDATE chat_local_assignment_grant SET revoked_at=clock_timestamp() WHERE assignment_id=$1 AND action='SEND'"
                  : "UPDATE chat_local_assignment_grant SET expires_at=clock_timestamp()-interval '1 second' WHERE assignment_id=$1 AND action='SEND'",
                [assignment],
              );
              const reply = await c.socket
                .timeout(5000)
                .emitWithAck("chat:message", {
                  conversationId: conversation,
                  requestId: randomUUID(),
                  text: "Must be denied",
                });
              assert.equal(reply.ok, false);
              assert.equal(await count(), before);
            } finally {
              c.socket.close();
              await owner.query(
                "UPDATE chat_local_assignment_grant SET revoked_at=NULL,expires_at=clock_timestamp()+interval '1 hour' WHERE assignment_id=$1 AND action='SEND'",
                [assignment],
              );
            }
          },
        );
      await t.test(
        "authoritatively revoked BFF session denies reconnect without writes",
        async () => {
          const before = await count();
          await bff.query(
            "UPDATE startup_fixture SET revoked=true WHERE nonce=$1",
            [nonce],
          );
          const c = await connect(run.context.cookie);
          assert.equal(c.accepted, false);
          c.socket.close();
          assert.equal(await count(), before);
        },
      );
    } finally {
      await stop(run.child);
    }
  } finally {
    await Promise.all([owner.end(), bff.end()]);
  }
});
