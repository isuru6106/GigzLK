const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { Pool } = require("pg"),
  { randomUUID } = require("node:crypto");
const { createLocalChatSessionPorts } = require("../dist/local-bindings");
const { phase3ChatComposition } = require("../dist/phase3-composition");
const { ChatService } = require("../dist/chat");
function pool(name) {
  const u = new URL(process.env[name]);
  assert.equal(u.hostname, "127.0.0.1");
  assert.equal(u.pathname, "/gigzlk_chat");
  return new Pool({
    connectionString: u.href,
    options: "-c search_path=public",
  });
}
test("local Chat DB grants supplement independent cookie/Auth/Contract facts using separate LOGINs", async (t) => {
  const owner = pool("LOCAL_CHAT_OWNER_URL"),
    runtime = pool("LOCAL_CHAT_RUNTIME_URL"),
    authority = pool("LOCAL_CHAT_AUTHORITY_URL");
  const worker = randomUUID(),
    publisher = randomUUID(),
    outsider = randomUUID(),
    sid = randomUUID(),
    assignment = randomUUID();
  const env = {
    NODE_ENV: "test",
    CHAT_ACCEPTING_COMPOSITION: "true",
    CHAT_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
    CHAT_LOCAL_BINDINGS: "LOCAL_E2E_V1",
    CHAT_LOCAL_EPOCH: process.env.LOCAL_TEST_EPOCH,
    PORT: "3015",
    CHAT_BROWSER_ORIGIN: "https://localhost:18444",
    CHAT_SOCKET_ORIGINS: "https://localhost:18444",
    CHAT_SESSION_COOKIE_NAME: "gigzlk-session",
    CHAT_REDACTION_RELAY_ENABLED: "false",
  };
  let revoked = false,
    facts = {
      assignmentId: assignment,
      workerId: worker,
      publisherId: publisher,
      revision: 1,
      acceptedContractRevision: 1,
      state: "CONTRACT_ACCEPTED",
    };
  const original = {
    accountId: worker,
    serviceId: "verified-chat-fixture",
    sessionId: sid,
    expiresAt: Date.now() + 1800000,
  };
  const resolvers = {
    async resolveCookie(value) {
      if (value !== "a".repeat(64)) throw Error("No custody");
      return original;
    },
    async current(s) {
      if (revoked) throw Error("Authoritative session revoked");
      return { ...s };
    },
    async assignment() {
      return { ...facts };
    },
  };
  const signal = new AbortController().signal;
  try {
    await owner.query(
      "INSERT INTO chat_local_control(id,enabled,epoch) VALUES(1,true,$1) ON CONFLICT(id) DO UPDATE SET enabled=true,epoch=EXCLUDED.epoch",
      [env.CHAT_LOCAL_EPOCH],
    );
    await owner.query(
      "INSERT INTO chat_local_session_grant(session_id,account_id,service_id,revision,expires_at) VALUES($1,$2,$3,1,clock_timestamp()+interval '1 hour')",
      [sid, worker, original.serviceId],
    );
    for (const action of ["OPEN", "HISTORY", "SEND"])
      await owner.query(
        "INSERT INTO chat_local_assignment_grant(assignment_id,account_id,action,worker_id,publisher_id,contract_revision,revision,expires_at) VALUES($1,$2,$3,$2,$4,1,1,clock_timestamp()+interval '1 hour')",
        [assignment, worker, action, publisher],
      );
    const ports = createLocalChatSessionPorts(env, authority, resolvers),
      session = await ports.admitCookie("a".repeat(64), signal);
    await t.test(
      "missing resolver/opt-in/production fails closed and cookie/session state is independently rechecked",
      async () => {
        assert.throws(() => createLocalChatSessionPorts(env, authority));
        assert.equal(
          createLocalChatSessionPorts({}, authority, resolvers),
          undefined,
        );
        assert.throws(() =>
          createLocalChatSessionPorts(
            { ...env, NODE_ENV: "production" },
            authority,
            resolvers,
          ),
        );
        await assert.rejects(ports.admitCookie("b".repeat(64), signal));
        revoked = true;
        await assert.rejects(ports.current(session, signal));
        revoked = false;
        await assert.rejects(
          ports.current({ ...session, accountId: outsider }, signal),
        );
        await assert.rejects(
          ports.current({ ...session, bindingId: randomUUID() }, signal),
        );
      },
    );
    let id;
    await t.test(
      "verified participant and exact per-action grant permit runtime messaging; foreign parties deny",
      async () => {
        const composition = phase3ChatComposition(env, ports),
          socket = {
            request: {
              headersDistinct: { cookie: ["gigzlk-session=" + "a".repeat(64)] },
            },
            handshake: {
              headers: { origin: env.CHAT_BROWSER_ORIGIN },
              auth: {},
              query: { EIO: "4", transport: "websocket" },
            },
          };
        const admitted = await composition.socketAuthority.admit(socket),
          chat = new ChatService(runtime, admitted);
        id = await chat.open(assignment);
        assert.equal(
          (await chat.send(id, randomUUID(), "Synthetic local binding")).body,
          "Synthetic local binding",
        );
        facts = { ...facts, workerId: outsider };
        await assert.rejects(
          ports.conversation(session, assignment, "HISTORY", signal),
        );
        facts = { ...facts, workerId: worker };
        facts = { ...facts, acceptedContractRevision: 2 };
        await assert.rejects(
          ports.conversation(session, assignment, "SEND", signal),
        );
        facts = { ...facts, acceptedContractRevision: 1, revision: 2 };
        // Assignment revision is distinct from the immutable accepted terms.
        await ports.conversation(session, assignment, "HISTORY", signal);
      },
    );
    await t.test(
      "revoking SEND preserves read grants but prevents new writes; session revision cannot be silently adopted",
      async () => {
        await owner.query(
          "UPDATE chat_local_assignment_grant SET revoked_at=clock_timestamp() WHERE assignment_id=$1 AND action='SEND'",
          [assignment],
        );
        assert.equal(
          (await ports.conversation(session, assignment, "HISTORY", signal))
            .workerId,
          worker,
        );
        await assert.rejects(
          ports.conversation(session, assignment, "SEND", signal),
        );
        const composition = phase3ChatComposition(env, ports),
          request = {
            method: "GET",
            url: "/internal/v1/chat/conversations/" + id + "/messages?after=0",
            headersDistinct: {
              cookie: ["gigzlk-session=" + "a".repeat(64)],
              origin: [env.CHAT_BROWSER_ORIGIN],
            },
          };
        const bound = composition.httpAuthority.forRequest(request),
          chat = new ChatService(runtime, bound);
        const before = (
          await runtime.query(
            "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
            [id],
          )
        ).rows[0].count;
        await assert.rejects(chat.send(id, randomUUID(), "Denied send"));
        assert.equal(
          (
            await runtime.query(
              "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
              [id],
            )
          ).rows[0].count,
          before,
        );
        await owner.query(
          "UPDATE chat_local_session_grant SET revision=2 WHERE session_id=$1",
          [sid],
        );
        await assert.rejects(ports.current(session, signal));
        const next = await ports.admitCookie("a".repeat(64), signal);
        await ports.current(next, signal);
        await assert.rejects(ports.current(session, signal));
        await assert.rejects(
          authority.query("UPDATE chat_local_control SET enabled=true"),
        );
        await assert.rejects(
          runtime.query("SELECT * FROM chat_local_assignment_grant"),
        );
      },
    );
  } finally {
    await Promise.all([owner.end(), runtime.end(), authority.end()]);
  }
});
