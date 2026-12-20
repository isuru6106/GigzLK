// Actual localhost TLS + Socket.IO + real BFF/custody/SQL. Native Auth/Contract
// remain explicit fixture providers. Never targets the shared browser port/process.
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  { createServer } = require("node:https"),
  { once } = require("node:events"),
  { randomUUID, randomBytes } = require("node:crypto"),
  { AsyncLocalStorage } = require("node:async_hooks"),
  { syncBuiltinESMExports } = require("node:module"),
  { Pool, Client } = require("pg"),
  { io } = require("socket.io-client");
const { createLocalChatGateway } = require("../dist/local-bindings"),
  { connectSocketRedis } = require("../dist/socket-gateway");
const defer = () => Promise.withResolvers();
test("native TLS SEND keeps fresh boundaries, fits the unmodified browser budget and counts actual BFF/SQL/control work", async (t) => {
  const nonce = process.env.CHAT_STARTUP_FIXTURE_NONCE;
  assert.match(nonce ?? "", /^[0-9a-f]{16}$/);
  const u = new URL(process.env.CHAT_STARTUP_OWNER_URL);
  assert.equal(u.hostname, "127.0.0.1");
  assert.equal(u.pathname, "/gigzlk_chat");
  const owner = new Pool({ connectionString: u.href }),
    bff = new Pool({
      connectionString: process.env.CHAT_STARTUP_BFF_OWNER_URL,
      options: "-c search_path=bff_phase3,pg_catalog",
    }),
    runtime = new Pool({
      connectionString: process.env.CHAT_STARTUP_RUNTIME_URL,
      application_name: "chat-send-owned-runtime",
      max: 1,
      connectionTimeoutMillis: 2000,
    });
  const als = new AsyncLocalStorage(),
    metrics = new Map(),
    plans = new Map(),
    clients = [],
    profiles = [];
  const originalQuery = Client.prototype.query,
    originalRead = fs.readFileSync;
  let recipientHold, control, redis, server, attached;
  Client.prototype.query = function (...args) {
    const m = als.getStore(),
      text = typeof args[0] === "string" ? args[0] : (args[0]?.text ?? "");
    const work = m?.active ? m : m?.fanout;
    if (work) work.sql++;
    const result = originalQuery.apply(this, args);
    const phase = m?.active ? m.plan?.pauseSQL : undefined;
    if (
      phase &&
      result &&
      typeof result.then === "function" &&
      ((phase.kind === "insert" && /^INSERT INTO chat_message\(/i.test(text)) ||
        (phase.kind === "lookup" &&
          /^SELECT sequence::text,sender_id,body,created_at FROM chat_message WHERE/i.test(
            text,
          )))
    )
      return result.then(async (value) => {
        phase.entered.resolve();
        await phase.resume.promise;
        return value;
      });
    return result;
  };
  fs.readFileSync = function (file, ...args) {
    const m = als.getStore();
    const work = m?.active ? m : m?.fanout;
    if (work && String(file).endsWith("control.json")) work.reads++;
    return originalRead.call(this, file, ...args);
  };
  syncBuiltinESMExports();
  const worker = randomUUID(),
    publisher = randomUUID(),
    assignment = randomUUID(),
    conversation = randomUUID(),
    sid = randomUUID(),
    pubsid = randomUUID(),
    pubnonce = randomBytes(8).toString("hex"),
    service = "tls-send-fixture";
  const epoch = process.env.LOCAL_TEST_EPOCH,
    origin = "https://localhost:18444",
    before = async () =>
      Number(
        (
          await owner.query(
            "SELECT count(*) FROM chat_message WHERE conversation_id=$1",
            [conversation],
          )
        ).rows[0].count,
      );
  const grant = async (state) =>
    owner.query(
      state === "revoke"
        ? "UPDATE chat_local_assignment_grant SET revoked_at=clock_timestamp() WHERE assignment_id=$1 AND account_id=$2 AND action='SEND'"
        : "UPDATE chat_local_assignment_grant SET revoked_at=NULL,expires_at=clock_timestamp()+interval '1 hour' WHERE assignment_id=$1 AND account_id=$2 AND action='SEND'",
      [assignment, worker],
    );
  Object.assign(process.env, {
    NODE_ENV: "development",
    BFF_PHASE3_ENABLED: "true",
    BFF_PHASE3_PROFILE: "LOCAL_REVIEWED_V1",
    MARKETPLACE_BFF_ORIGIN: origin,
  });
  const { pathToFileURL } = require("node:url"),
    path = require("node:path"),
    root = path.resolve(__dirname, "../../..");
  let originalTx, Custody;
  try {
    const { LocalBffCustody } = await import(
      pathToFileURL(
        path.join(root, "apps/marketplace/server/auth/local-custody.ts"),
      ).href
    );
    Custody = LocalBffCustody;
    originalTx = LocalBffCustody.prototype.tx;
    LocalBffCustody.prototype.tx = function (...args) {
      const m = als.getStore();
      const work = m?.active ? m : m?.fanout;
      if (work) work.custody++;
      return originalTx.apply(this, args);
    };
    const { signedControlFixture } = await import(
      pathToFileURL(
        path.join(
          root,
          "apps/marketplace/server/auth/local-control-fixture.mjs",
        ),
      ).href
    );
    control = signedControlFixture();
    const { createFixtureHost } =
      await import("./fixtures/local-startup-host.mjs");
    await owner.query(
      "INSERT INTO chat_local_control(id,enabled,epoch) VALUES(1,true,$1) ON CONFLICT(id) DO UPDATE SET enabled=true,epoch=EXCLUDED.epoch",
      [epoch],
    );
    await owner.query(
      "INSERT INTO chat_conversation(id,assignment_id,worker_id,publisher_id) VALUES($1,$2,$3,$4)",
      [conversation, assignment, worker, publisher],
    );
    for (const [account, session, n] of [
      [worker, sid, nonce],
      [publisher, pubsid, pubnonce],
    ]) {
      await bff.query(
        "INSERT INTO startup_fixture(nonce,worker_id,publisher_id,session_id,assignment_id,service_id) VALUES($1,$2,$3,$4,$5,$6)",
        [
          n,
          account,
          account === worker ? publisher : worker,
          session,
          assignment,
          service,
        ],
      );
      await owner.query(
        "INSERT INTO chat_local_session_grant(session_id,account_id,service_id,revision,expires_at) VALUES($1,$2,$3,1,clock_timestamp()+interval '1 hour')",
        [session, account, service],
      );
      for (const action of ["OPEN", "HISTORY", "SEND"])
        await owner.query(
          "INSERT INTO chat_local_assignment_grant(assignment_id,account_id,action,worker_id,publisher_id,contract_revision,revision,expires_at) VALUES($1,$2,$3,$4,$5,1,1,clock_timestamp()+interval '1 hour')",
          [assignment, account, action, worker, publisher],
        );
      const p = await createFixtureHost(
        { ...process.env, CHAT_STARTUP_FIXTURE_NONCE: n },
        {
          control,
          async onCurrent() {
            const m = als.getStore();
            if (m && !m.active) m.fanout.current++;
            if (m?.active) {
              m.current++;
              if (m.plan?.pauseCurrentAt === m.current) {
                m.plan.currentHold.work = m;
                m.plan.currentHold.custodyBefore = m.custody;
                m.plan.currentHold.entered.resolve();
                await m.plan.currentHold.resume.promise;
                m.plan.currentHold.resumed = true;
              }
            } else if (
              account === publisher &&
              recipientHold?.armed &&
              m?.id === recipientHold.targetId
            ) {
              recipientHold.armed = false;
              recipientHold.work = m.fanout;
              recipientHold.custodyBefore = m.fanout.custody;
              recipientHold.entered.resolve();
              await recipientHold.resume.promise;
              recipientHold.resumed = true;
            }
          },
        },
      );
      profiles.push(p);
    }
    const byCookie = new Map(
      profiles.map((p) => [p.fixtureCookie.slice("gigzlk-session=".length), p]),
    );
    const bindings = new Map();
    const resolvers = {
      async resolveCookie(value, signal) {
        const p = byCookie.get(value);
        if (!p) throw Error("Unknown fixture custody");
        const s = await p.chat.resolveCookie(value, signal);
        bindings.set(s.bindingId, p);
        return s;
      },
      async current(s, signal) {
        const p = bindings.get(s.bindingId);
        if (!p) throw Error("Unknown confirmed custody");
        return p.chat.current(s, signal);
      },
      async assignment(id, signal) {
        signal.throwIfAborted();
        assert.equal(id, assignment);
        return {
          assignmentId: id,
          workerId: worker,
          publisherId: publisher,
          state: "CONTRACT_ACCEPTED",
          revision: 1,
          acceptedContractRevision: 1,
        };
      },
    };
    const env = {
      NODE_ENV: "development",
      PORT: "3015",
      CHAT_ACCEPTING_COMPOSITION: "true",
      CHAT_RUNTIME_PROFILE: "REVIEWED_NON_PRODUCTION",
      CHAT_BROWSER_ORIGIN: origin,
      CHAT_SOCKET_ORIGINS: origin,
      CHAT_SESSION_COOKIE_NAME: "gigzlk-session",
      CHAT_REDACTION_RELAY_ENABLED: "false",
      CHAT_LOCAL_BINDINGS: "LOCAL_E2E_V1",
      CHAT_LOCAL_EPOCH: epoch,
      CHAT_AUTHORITY_DATABASE_URL: process.env.CHAT_STARTUP_AUTHORITY_URL,
    };
    redis = await connectSocketRedis(process.env.CHAT_TEST_REDIS_URL);
    const cert = fs.readFileSync(process.env.CHAT_SEND_TLS_CERT);
    server = createServer({
      key: fs.readFileSync(process.env.CHAT_SEND_TLS_KEY),
      cert,
    });
    attached = createLocalChatGateway(
      server,
      runtime,
      env,
      redis.ready,
      resolvers,
    );
    attached.gateway.io.adapter(redis.adapter);
    attached.gateway.io.on("connection", (s) => {
      const events = s.onevent,
        acks = new Map();
      s.onevent = function (packet) {
        if (packet.data?.[0] !== "chat:message")
          return events.call(this, packet);
        const request = packet.data[1],
          m = {
            id: request.requestId,
            fanout: { current: 0, custody: 0, sql: 0, reads: 0 },
            active: true,
            current: 0,
            custody: 0,
            sql: 0,
            reads: 0,
            start: performance.now(),
            plan: plans.get(request.requestId),
          };
        metrics.set(request.requestId, m);
        acks.set(String(packet.id), m);
        return als.run(m, () => events.call(this, packet));
      };
      s.conn.on("packetCreate", (packet) => {
        const match = /^3(\d+)\[/.exec(String(packet.data));
        if (!match) return;
        const m = acks.get(match[1]);
        if (m) {
          m.active = false;
          m.serverMs = performance.now() - m.start;
          acks.delete(match[1]);
        }
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = "https://127.0.0.1:" + server.address().port;
    const connect = async (index) => {
      const c = io(url, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        autoConnect: false,
        ca: cert,
        rejectUnauthorized: true,
        extraHeaders: { Origin: origin, Cookie: profiles[index].fixtureCookie },
      });
      clients.push(c);
      const connected = once(c, "connect");
      c.connect();
      await connected;
      assert.equal(
        (
          await c
            .timeout(5000)
            .emitWithAck("chat:join", { conversationId: conversation })
        ).ok,
        true,
      );
      return c;
    };
    let sender = await connect(0),
      recipient = await connect(1);
    const emit = async (c, plan) => {
      const requestId = randomUUID();
      if (plan) plans.set(requestId, plan);
      const start = performance.now(),
        reply = await c.timeout(5000).emitWithAck("chat:message", {
          conversationId: conversation,
          requestId,
          text: "Synthetic TLS phase test",
        });
      return {
        reply,
        clientMs: performance.now() - start,
        ...metrics.get(requestId),
      };
    };
    await t.test(
      "authorized TLS SEND has bounded fresh traversal counts and ACK below 4000ms",
      async () => {
        const delivered = once(recipient, "chat:message");
        const r = await emit(sender);
        assert.equal(r.reply.ok, true);
        assert.ok(r.clientMs < 4000, JSON.stringify(r));
        assert.equal(r.current, 7, JSON.stringify(r));
        assert.equal(r.custody, 2 * r.current);
        assert.ok(r.sql < 600, JSON.stringify(r));
        assert.ok(r.reads < 1000, JSON.stringify(r));
        assert.equal(r.active, false);
        t.diagnostic(
          "SEND_PROFILE " +
            JSON.stringify({
              current: r.current,
              custody: r.custody,
              sql: r.sql,
              controlReads: r.reads,
              clientMs: Math.round(r.clientMs),
              serverMs: Math.round(r.serverMs),
            }),
        );
        await delivered;
        assert.equal(r.fanout.current, 12);
        t.diagnostic(
          "POST_ACK_FANOUT_TWO_RECIPIENTS " + JSON.stringify(r.fanout),
        );
      },
    );
    await t.test(
      "already revoked SEND denies quickly without any message write",
      async () => {
        const n = await before();
        await grant("revoke");
        const r = await emit(sender);
        assert.equal(r.reply.ok, false);
        assert.ok(r.clientMs < 4000);
        assert.equal(await before(), n);
        t.diagnostic(
          "REVOKED_PROFILE " +
            JSON.stringify({
              current: r.current,
              custody: r.custody,
              sql: r.sql,
              controlReads: r.reads,
              clientMs: Math.round(r.clientMs),
            }),
        );
        await grant("restore");
        sender = await connect(0);
      },
    );
    for (const kind of ["lookup", "insert"])
      await t.test(
        "revocation after " +
          kind +
          " SQL wait cannot authorize mutation/commit",
        async () => {
          const n = await before(),
            phase = { kind, entered: defer(), resume: defer() },
            pending = emit(sender, { pauseSQL: phase });
          void pending.catch(() => {});
          await phase.entered.promise;
          await grant("revoke");
          phase.resume.resolve();
          const r = await pending;
          assert.equal(r.reply.ok, false);
          assert.equal(await before(), n);
          await grant("restore");
          sender = await connect(0);
        },
      );
    await t.test(
      "row-lock wait refreshes SEND authority before writing",
      async () => {
        const n = await before(),
          locker = await owner.connect();
        try {
          await locker.query("BEGIN");
          await locker.query(
            "SELECT id FROM chat_conversation WHERE id=$1 FOR UPDATE",
            [conversation],
          );
          const pending = emit(sender);
          void pending.catch(() => {});
          const end = Date.now() + 2000;
          for (;;) {
            const waiting = await owner.query(
              "SELECT 1 FROM pg_stat_activity WHERE application_name='chat-send-owned-runtime' AND wait_event_type='Lock'",
            );
            if (waiting.rowCount) break;
            if (Date.now() > end) throw Error("Expected owned row-lock wait");
            await new Promise((r) => setTimeout(r, 5));
          }
          await grant("revoke");
          await locker.query("ROLLBACK");
          assert.equal((await pending).reply.ok, false);
          assert.equal(await before(), n);
        } finally {
          await locker.query("ROLLBACK");
          locker.release();
          await grant("restore");
        }
        sender = await connect(0);
      },
    );
    await t.test(
      "withdrawal during final ACK authority wait withholds disclosure after an authorized commit",
      async () => {
        const n = await before(),
          hold = { entered: defer(), resume: defer() },
          pending = emit(sender, { pauseCurrentAt: 7, currentHold: hold });
        void pending.catch(() => {});
        await hold.entered.promise;
        let settled = false;
        void pending.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        try {
          await new Promise(setImmediate);
          assert.equal(hold.resumed, undefined);
          assert.equal(
            hold.work.custody,
            hold.custodyBefore,
            "Real custody must not start before barrier resume",
          );
          assert.equal(
            settled,
            false,
            "No ACK while the current-session hook is paused",
          );
          await grant("revoke");
          assert.equal(hold.work.custody, hold.custodyBefore);
          assert.equal(
            await before(),
            n + 1,
            "Only the previously authorized commit exists",
          );
          hold.resume.resolve();
          const r = await pending;
          assert.equal(hold.resumed, true);
          assert.equal(r.reply.ok, false);
          assert.equal(Object.hasOwn(r.reply, "data"), false);
          assert.equal(await before(), n + 1);
        } finally {
          hold.resume.resolve();
          await pending.catch(() => {});
          await grant("restore");
        }
        sender = await connect(0);
      },
    );
    await t.test(
      "two concurrent senders retain serialization and sub-budget acknowledgements",
      async () => {
        const n = await before(),
          results = await Promise.all([emit(sender), emit(recipient)]);
        for (const r of results) {
          assert.equal(r.reply.ok, true);
          assert.ok(r.clientMs < 4000, JSON.stringify(r));
        }
        assert.equal(await before(), n + 2);
        t.diagnostic(
          "CONCURRENT_PROFILE " +
            JSON.stringify(
              results.map((r) => ({
                current: r.current,
                custody: r.custody,
                sql: r.sql,
                controlReads: r.reads,
                clientMs: Math.round(r.clientMs),
              })),
            ),
        );
      },
    );
    await t.test(
      "recipient session withdrawn while fanout waits receives no message",
      async () => {
        let leaked = false,
          target;
        recipient.on("chat:message", (message) => {
          if (message.message.sequence === target) leaked = true;
        });
        const r = await emit(sender);
        assert.equal(r.reply.ok, true);
        target = r.reply.data.sequence;
        recipientHold = {
          armed: true,
          targetId: r.id,
          entered: defer(),
          resume: defer(),
        };
        await recipientHold.entered.promise;
        const committed = await before();
        try {
          await new Promise(setImmediate);
          assert.equal(recipientHold.resumed, undefined);
          assert.equal(
            recipientHold.work.custody,
            recipientHold.custodyBefore,
            "Recipient custody must wait for explicit resume",
          );
          assert.equal(recipient.connected, true);
          assert.equal(leaked, false);
          const disconnected = once(recipient, "disconnect");
          await bff.query(
            "UPDATE startup_fixture SET revoked=true WHERE nonce=$1",
            [pubnonce],
          );
          assert.equal(recipientHold.work.custody, recipientHold.custodyBefore);
          assert.equal(await before(), committed);
          recipientHold.resume.resolve();
          await disconnected;
          assert.equal(recipientHold.resumed, true);
          assert.equal(leaked, false);
          assert.equal(
            await before(),
            committed,
            "Revoked recipient causes no additional write",
          );
        } finally {
          recipientHold.resume.resolve();
        }
      },
    );
  } finally {
    for (const c of clients) c.close();
    await attached?.gateway.close();
    await attached?.closeAuthority();
    await redis?.close();
    for (const p of profiles) await p.close();
    control?.dispose();
    await Promise.all([owner.end(), bff.end(), runtime.end()]);
    if (Custody && originalTx) Custody.prototype.tx = originalTx;
    Client.prototype.query = originalQuery;
    fs.readFileSync = originalRead;
    syncBuiltinESMExports();
  }
});
