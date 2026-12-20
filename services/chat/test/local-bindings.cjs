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
  let substitute = false;
  let pause,
    revoked = false,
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
    bindingId: "c".repeat(43),
    expiresAt: Date.now() + 1800000,
  };
  const resolvers = {
    async resolveCookie(value) {
      if (value !== "a".repeat(64)) throw Error("No custody");
      return original;
    },
    async current(s) {
      assert.equal(
        s.bindingId,
        original.bindingId,
        "BFF receives its original custody handle",
      );
      if (
        pause?.kind === "session" &&
        pause.assignmentCalls === 2 &&
        !pause.enteredOnce
      ) {
        pause.enteredOnce = true;
        pause.entered.resolve();
        await pause.resume.promise;
      }
      if (revoked) throw Error("Authoritative session revoked");
      return substitute ? { ...s, accountId: publisher } : { ...s };
    },
    async assignment() {
      if (
        pause &&
        ++pause.assignmentCalls === 2 &&
        pause.kind === "assignment"
      ) {
        pause.enteredOnce = true;
        pause.entered.resolve();
        await pause.resume.promise;
      }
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
    assert.notEqual(
      session.bindingId,
      original.bindingId,
      "Local admission has its own handle",
    );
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
      "compound SEND cannot adopt a substituted identity before transaction execution",
      async () => {
        let transactions = 0;
        const before = (
          await runtime.query(
            "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
            [id],
          )
        ).rows[0].count;
        const watched = {
          query: runtime.query.bind(runtime),
          async connect() {
            transactions++;
            return runtime.connect();
          },
        };
        const authority = {
          admittedPrincipal: Object.freeze({
            accountId: worker,
            serviceId: original.serviceId,
          }),
          async verify() {
            throw Error("Compound path expected");
          },
          async requireConversation() {
            throw Error("Compound path expected");
          },
          authorizeAction(principal, id, action) {
            return ports.authorizeAction(session, id, action, signal);
          },
        };
        substitute = true;
        try {
          await assert.rejects(
            new ChatService(watched, authority).send(
              id,
              randomUUID(),
              "Never written",
            ),
          );
          assert.equal(transactions, 0);
          assert.equal(
            (
              await runtime.query(
                "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
                [id],
              )
            ).rows[0].count,
            before,
          );
        } finally {
          substitute = false;
        }
      },
    );
    for (const compound of [false, true])
      for (const kind of ["assignment", "session"])
        for (const withdrawal of ["revoked", "expired"]) {
          await t.test(
            (compound ? "compound SEND " : "legacy SEND ") +
              withdrawal +
              " during withheld " +
              kind +
              " after initial grant read denies before any insert",
            async () => {
              const held = {
                kind,
                assignmentCalls: 0,
                enteredOnce: false,
                entered: Promise.withResolvers(),
                resume: Promise.withResolvers(),
              };
              let checks = 0,
                inserts = 0;
              const watchedPool = {
                query: runtime.query.bind(runtime),
                async connect() {
                  const client = await runtime.connect();
                  return new Proxy(client, {
                    get(target, key) {
                      if (key === "query")
                        return (...args) => {
                          if (
                            /^INSERT INTO chat_message\b/i.test(String(args[0]))
                          )
                            inserts++;
                          return client.query(...args);
                        };
                      const value = Reflect.get(target, key);
                      return typeof value === "function"
                        ? value.bind(target)
                        : value;
                    },
                  });
                },
              };
              const bound = {
                async verify() {
                  await ports.current(session, signal);
                  return session;
                },
                async requireConversation() {
                  return {
                    assignmentId: assignment,
                    workerId: worker,
                    publisherId: publisher,
                  };
                },
                async requireAction(principal, id, action) {
                  if (++checks === 2) pause = held;
                  await ports.conversation(session, id, action, signal);
                },
              };
              if (compound) {
                bound.admittedPrincipal = Object.freeze({
                  accountId: worker,
                  serviceId: original.serviceId,
                });
                bound.authorizeAction = async (principal, id, action) => {
                  if (++checks === 2) pause = held;
                  return ports.authorizeAction(session, id, action, signal);
                };
              }
              const before = (
                await runtime.query(
                  "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
                  [id],
                )
              ).rows[0].count;
              const pending = new ChatService(watchedPool, bound).send(
                id,
                randomUUID(),
                "Must never be written",
              );
              void pending.catch(() => {});
              try {
                await held.entered.promise;
                await owner.query(
                  withdrawal === "revoked"
                    ? "UPDATE chat_local_assignment_grant SET revoked_at=clock_timestamp() WHERE assignment_id=$1 AND action='SEND'"
                    : "UPDATE chat_local_assignment_grant SET expires_at=clock_timestamp()-interval '1 second' WHERE assignment_id=$1 AND action='SEND'",
                  [assignment],
                );
                held.resume.resolve();
                await assert.rejects(pending, /Chat action grant unavailable/);
                assert.equal(inserts, 0, "No message INSERT may be attempted");
                assert.equal(
                  (
                    await runtime.query(
                      "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
                      [id],
                    )
                  ).rows[0].count,
                  before,
                );
              } finally {
                held.resume.resolve();
                await pending.catch(() => {});
                pause = undefined;
                await owner.query(
                  "UPDATE chat_local_assignment_grant SET revoked_at=NULL,expires_at=clock_timestamp()+interval '1 hour' WHERE assignment_id=$1 AND action='SEND'",
                  [assignment],
                );
              }
            },
          );
        }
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
    await t.test(
      "shortened session expiry is checked after the final grant IO",
      async () => {
        const expiry = Date.now() + 60000;
        const expiring = createLocalChatSessionPorts(env, authority, {
          ...resolvers,
          async current(s) {
            return { ...s, expiresAt: expiry };
          },
        });
        const fresh = await expiring.admitCookie("a".repeat(64), signal);
        const query = authority.query.bind(authority),
          clock = Date.now;
        let reads = 0;
        authority.query = async (...args) => {
          const result = await query(...args);
          if (
            /^SELECT worker_id,publisher_id,contract_revision,revision FROM chat_local_assignment_grant/.test(
              String(args[0]),
            ) &&
            ++reads === 2
          )
            Date.now = () => expiry + 1;
          return result;
        };
        try {
          await assert.rejects(
            expiring.authorizeAction(fresh, assignment, "HISTORY", signal),
            /Chat session expired/,
          );
        } finally {
          Date.now = clock;
          authority.query = query;
        }
      },
    );
  } finally {
    await Promise.all([owner.end(), runtime.end(), authority.end()]);
  }
});
