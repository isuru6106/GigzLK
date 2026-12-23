const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { Pool } = require("pg");
const { io } = require("socket.io-client");
const { ChatService } = require("../dist/chat");
const {
  ChatSocketGateway,
  DeniedSocketAuthority,
  connectSocketRedis,
} = require("../dist/socket-gateway");
const {
  JoinSchema,
  SendSchema,
  NotificationPushSchema,
} = require("../dist/transport-schemas");

const sockets = [],
  nodes = [];
let admin, pool, schema, conversation;
const permitted = new Map([
  ["worker", true],
  ["publisher", true],
  ["outsider", false],
]);
const principal = new Map();
let healthy = true;
const origin = "https://fixture.example.invalid";
const authority = {
  async admit(socket) {
    const account = socket.handshake.auth.proof;
    if (!["worker", "publisher", "outsider"].includes(account))
      throw Error("Denied");
    return {
      async verify() {
        if (!permitted.get(account)) throw Error("Revoked");
        return {
          accountId: principal.get(account) || account,
          serviceId: "synthetic-test-service",
        };
      },
      async requireConversation(identity, assignmentId) {
        if (!permitted.get(account)) throw Error("Revoked");
        return { assignmentId, workerId: "worker", publisherId: "publisher" };
      },
    };
  },
  async notification(identity) {
    if (identity.accountId !== "publisher") throw Error("Denied");
  },
};
async function node(
  auth = authority,
  service = (a) => new ChatService(pool, a),
  relayReady = () => { assert.equal(healthy, true); },
) {
  const redis = await connectSocketRedis(process.env.CHAT_TEST_REDIS_URL);
  const server = createServer((req, res) => {
    res.writeHead(404).end();
  });
  const gateway = new ChatSocketGateway(
    server,
    auth,
    service,
    [origin],
    () => healthy && redis.ready(),
    () => { assert.equal(healthy && redis.ready(), true); relayReady(); }, // Synthetic relay authority only.
  );
  gateway.io.adapter(redis.adapter);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const result = {
    gateway,
    redis,
    url: "http://127.0.0.1:" + server.address().port,
  };
  nodes.push(result);
  return result;
}
function client(node, proof, suppliedOrigin = origin) {
  const socket = io(node.url, {
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
    timeout: 2000,
    extraHeaders: { Origin: suppliedOrigin },
    auth: { proof },
  });
  sockets.push(socket);
  return socket;
}
async function connected(node, proof) {
  const socket = client(node, proof);
  await once(socket, "connect");
  return socket;
}
const ack = (socket, event, payload) =>
  socket.timeout(3000).emitWithAck(event, payload);
before(async () => {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));
  assert.equal(url.pathname, "/gigzlk_chat");
  admin = new Pool({ connectionString: url.href });
  schema = "socket_" + randomUUID().replaceAll("-", "");
  await admin.query('CREATE SCHEMA "' + schema + '"');
  pool = new Pool({
    connectionString: url.href,
    options: "-c search_path=" + schema,
  });
  await pool.query(readFileSync("migrations/001_chat.sql", "utf8"));
    await pool.query(readFileSync("migrations/002_read_and_moderation.sql", "utf8"));
    await pool.query(readFileSync("migrations/003_redaction_handoff.sql", "utf8"));
  const chat = new ChatService(
    pool,
    await authority.admit({ handshake: { auth: { proof: "worker" } } }),
  );
  conversation = await chat.open("synthetic-assignment");
  await node();
  await node();
});
after(async () => {
  for (const socket of sockets) socket.disconnect();
  for (const node of nodes) {
    await node.gateway.close();
    await node.redis.close();
  }
  if (pool) await pool.end();
  if (admin) {
    if (schema) await admin.query('DROP SCHEMA "' + schema + '" CASCADE');
    await admin.end();
  }
});
test("wire schemas reject supplied identity, malformed IDs and client notification content", () => {
  assert.equal(
    JoinSchema.safeParse({ conversationId: conversation, accountId: "worker" })
      .success,
    false,
  );
  assert.equal(
    SendSchema.safeParse({
      conversationId: conversation,
      requestId: randomUUID(),
      text: "",
    }).success,
    false,
  );
  assert.equal(
    NotificationPushSchema.safeParse({
      notificationId: randomUUID(),
      kind: "INBOX_CHANGED",
      text: "secret",
    }).success,
    false,
  );
});
test("runtime authority rejects a handshake despite healthy Redis", async () => {
  const denied = await node(new DeniedSocketAuthority());
  const socket = client(denied, "worker");
  const [error] = await once(socket, "connect_error");
  assert.equal(error.message, "SOCKET_ACCESS_DENIED");
});
test("unapproved origin and outsider cannot establish a session", async () => {
  await once(
    client(nodes[0], "worker", "https://outsider.example.invalid"),
    "connect_error",
  );
  await once(client(nodes[0], "outsider"), "connect_error");
});
test("cross-node delivery re-fetches committed messages and retries remain idempotent", async () => {
  const worker = await connected(nodes[0], "worker"),
    publisher = await connected(nodes[1], "publisher");
  for (const s of [worker, publisher])
    assert.equal(
      (await ack(s, "chat:join", { conversationId: conversation })).ok,
      true,
    );
  const delivery = once(publisher, "chat:message");
  const request = {
    conversationId: conversation,
    requestId: randomUUID(),
    text: "Durable message",
  };
  const first = await ack(worker, "chat:message", request);
  assert.equal(first.ok, true);
  const [delivered] = await delivery;
  assert.equal(delivered.message.sequence, first.data.sequence);
  assert.equal(delivered.message.body, request.text);
  assert.equal(
    (await ack(worker, "chat:message", request)).data.sequence,
    first.data.sequence,
  );
  assert.equal(
    (await pool.query("SELECT count(*) FROM chat_message")).rows[0].count,
    "1",
  );
  worker.disconnect();
  publisher.disconnect();
});
test("committed redaction crosses two Redis nodes, reconnect history masks old text, and revoked recipients receive nothing", async () => {
  const {ChatRedactionHandoff}=require('../dist/redaction-handoff');
  const {ChatHttpModule}=require('../dist/chat-http.module');
  const {NestFactory}=require('@nestjs/core');
  const a=await authority.admit({handshake:{auth:{proof:'worker'}}});
  const chat=new ChatService(pool,{...a,async requireModeration(){}});
  const room=await chat.open('redaction-fixture');
  const sent=await chat.send(room,randomUUID(),'Retained private fixture');
  const worker=await connected(nodes[0],'worker'),publisher=await connected(nodes[1],'publisher');
  for(const s of [worker,publisher])assert.equal((await ack(s,'chat:join',{conversationId:room})).ok,true);
  const target=once(publisher,'chat:message');
  const op=randomUUID();await chat.softDelete(room,sent.sequence,op,'POLICY');
  // A fresh service process/HTTP request sees durable state, not mounted cache.
  const app=await NestFactory.create(ChatHttpModule.withOptions(pool,{forRequest(){return a}}),{logger:false});
  await app.listen(0,'127.0.0.1');
  try{
    const read=async()=>{const r=await fetch((await app.getUrl())+'/internal/v1/chat/conversations/'+room+'/messages?after=0');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');return r.json()};
    const fresh=(await read())[0];assert.equal(fresh.body,null);assert.equal(fresh.deleted,true);assert.equal(fresh.sequence,sent.sequence);
    const relay=new ChatRedactionHandoff(pool,{assertReady(){assert.equal(healthy,true)},publish:ref=>nodes[0].gateway.invalidateConversation(ref)});
    assert.equal(await relay.runOnce(),1);
    const [event]=await target;assert.equal(event.message.body,null);assert.equal(event.message.deleted,true);
    assert.equal(JSON.stringify(event).includes('Retained private fixture'),false);
    const repeated=once(publisher,'chat:message');
    await nodes[0].gateway.invalidateConversation({conversationId:room,sequence:sent.sequence});
    const [replayed]=await repeated;assert.deepEqual(replayed,event);
    assert.equal(await relay.runOnce(),0,'replayed transport does not reopen settled custody');
    const rejected=await nodes[0].gateway.io.serverSideEmitWithAck('internal:chat:redaction',{conversationId:room,sequence:sent.sequence,body:'Unapproved fixture text'});
    assert.ok(rejected.length>0);assert.ok(rejected.every(value=>JSON.stringify(value)==='{"ok":false}'));
    publisher.disconnect();
    const replacement=await connected(nodes[1],'publisher');assert.equal((await ack(replacement,'chat:join',{conversationId:room})).ok,true);
    assert.equal((await read())[0].body,null);replacement.disconnect();
    // A revoked member cannot receive even the redacted identity/metadata.
    const revoked=await connected(nodes[1],'publisher');await ack(revoked,'chat:join',{conversationId:room});
    let leaked=false;revoked.on('chat:message',()=>{leaked=true});permitted.set('publisher',false);
    const disconnected=once(revoked,'disconnect');await assert.rejects(nodes[0].gateway.invalidateConversation({conversationId:room,sequence:sent.sequence}),/Redaction transport unavailable/);
    await disconnected;assert.equal(leaked,false);
    await once(client(nodes[1],'publisher'),'connect_error');
  }finally{permitted.set('publisher',true);worker.disconnect();publisher.disconnect();await app.close()}
});


test('Phase3 cookie/session composition joins, sends and revokes against real PostgreSQL/Redis with synthetic identity ports',async()=>{
  const {phase3ChatComposition}=require('../dist/phase3-composition');
  let allowed=true,admitted=0;const actions=[];
  const ports={async admitCookie(selector){assert.equal(selector,'a'.repeat(64));admitted++;return {accountId:'worker',serviceId:'phase3-fixture',sessionId:'session-fixture',expiresAt:Date.now()+60000}},
    async current(s){if(!allowed)throw Error('Revoked');return s},
    async conversation(s,assignmentId,action){actions.push(action);return {assignmentId,workerId:'worker',publisherId:'publisher'}}};
  const c=phase3ChatComposition({NODE_ENV:'test',CHAT_ACCEPTING_COMPOSITION:'true',CHAT_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',PORT:'3015',CHAT_SESSION_COOKIE_NAME:'fixture_session',CHAT_BROWSER_ORIGIN:origin,CHAT_SOCKET_ORIGINS:origin},ports);
  const host=await node(c.socketAuthority,a=>c.service(pool,a));
  const connect=()=>{const s=io(host.url,{transports:['websocket'],forceNew:true,reconnection:false,timeout:2000,extraHeaders:{Origin:origin,Cookie:'fixture_session='+'a'.repeat(64)}});sockets.push(s);return s};
  const s=connect();await once(s,'connect');assert.equal((await ack(s,'chat:join',{conversationId:conversation})).ok,true);
  const selfDelivery=once(s,'chat:message');
  const sent=await ack(s,'chat:message',{conversationId:conversation,requestId:randomUUID(),text:'Synthetic cookie composition message'});assert.equal(sent.ok,true);assert.ok(actions.includes('SEND'));assert.equal(admitted,1);await selfDelivery;
  allowed=false;const count=(await pool.query('SELECT count(*) FROM chat_message')).rows[0].count;
  assert.equal((await ack(s,'chat:message',{conversationId:conversation,requestId:randomUUID(),text:'Must deny'})).ok,false);
  assert.equal((await pool.query('SELECT count(*) FROM chat_message')).rows[0].count,count);
  const retry=connect();await once(retry,'connect_error');s.disconnect();retry.disconnect();
});

test("recipient revocation after joining prevents cross-node disclosure", async () => {
  const publisher = await connected(nodes[1], "publisher"),
    worker = await connected(nodes[0], "worker");
  for (const s of [worker, publisher])
    await ack(s, "chat:join", { conversationId: conversation });
  let received = false;
  publisher.on("chat:message", () => {
    received = true;
  });
  permitted.set("publisher", false);
  const gone = once(publisher, "disconnect");
  await ack(worker, "chat:message", {
    conversationId: conversation,
    requestId: randomUUID(),
    text: "Do not disclose",
  });
  await gone;
  assert.equal(received, false);
  permitted.set("publisher", true);
  worker.disconnect();
});
test("notification invalidation crosses nodes only to a currently authorized recipient", async () => {
  const publisher = await connected(nodes[1], "publisher");
  const event = once(publisher, "notification:push");
  const notification = { notificationId: randomUUID(), kind: "INBOX_CHANGED" };
  await nodes[0].gateway.push(notification);
  assert.deepEqual((await event)[0], notification);
  publisher.disconnect();
});
test("identity substitution and missing room permission deny message mutation", async () => {
  const worker = await connected(nodes[0], "worker");
  principal.set("worker", "publisher");
  const result = await ack(worker, "chat:join", {
    conversationId: conversation,
  });
  assert.equal(result.ok, false);
  principal.delete("worker");
  const next = await connected(nodes[0], "worker");
  assert.equal(
    (
      await ack(next, "chat:message", {
        conversationId: conversation,
        requestId: randomUUID(),
        text: "No join",
      })
    ).ok,
    false,
  );
});
for (const changedField of ["accountId", "serviceId"]) {
  for (const switchAt of [2, 3]) {
    test(`${changedField} substitution at verification ${switchAt} cannot adopt a new service context or attempt SQL`, async () => {
      let armed = false,
        calls = 0,
        executions = 0,
        connections = 0,
        sql = 0,
        writes = 0;
      const admitted = {
        accountId: "worker",
        serviceId: "synthetic-test-service",
      };
      const mutable = {
        async admit() {
          return {
            async verify() {
              if (armed && ++calls >= switchAt)
                return {
                  ...admitted,
                  [changedField]:
                    changedField === "accountId"
                      ? "publisher"
                      : "substituted-service",
                };
              return { ...admitted };
            },
            async requireConversation(identity, assignmentId) {
              return {
                assignmentId,
                workerId: "worker",
                publisherId: "publisher",
              };
            },
          };
        },
        async notification() {
          throw Error("Denied");
        },
      };
      const observe = (target) =>
        new Proxy(target, {
          get(target, key) {
            const value = Reflect.get(target, key, target);
            if (key === "query")
              return (...args) => {
                if (armed) {
                  sql++;
                  const text =
                    typeof args[0] === "string" ? args[0] : args[0]?.text || "";
                  if (/\b(?:INSERT|UPDATE|DELETE)\b/i.test(text)) writes++;
                }
                return value.apply(target, args);
              };
            if (key === "connect")
              return async () => {
                if (armed) connections++;
                return observe(await target.connect());
              };
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      const fixture = await node(mutable, (pinned) => {
        const domain = new ChatService(observe(pool), pinned);
        return {
          history: (...args) => domain.history(...args),
          send: (...args) => {
            executions++;
            return domain.send(...args);
          },
        };
      });
      const worker = await connected(fixture, "worker");
      assert.equal(
        (await ack(worker, "chat:join", { conversationId: conversation })).ok,
        true,
      );
      const requestId = randomUUID();
      armed = true;
      const result = await ack(worker, "chat:message", {
        conversationId: conversation,
        requestId,
        text: "Never insert as substituted identity",
      });
      assert.deepEqual(result, {
        ok: false,
        code: "SOCKET_OPERATION_UNAVAILABLE",
      });
      assert.equal(calls, switchAt);
      assert.equal(executions, switchAt === 2 ? 0 : 1);
      assert.equal(connections, 0, "No transaction/client may be acquired");
      assert.equal(
        sql,
        0,
        "Reject before any domain SQL, including transaction acquisition",
      );
      assert.equal(writes, 0, "No INSERT/UPDATE/DELETE may be attempted");
      assert.equal(
        (
          await pool.query(
            "SELECT count(*) FROM chat_message WHERE request_id=$1",
            [requestId],
          )
        ).rows[0].count,
        "0",
      );
      worker.disconnect();
    });
  }
}

test('relay flag disabled during publication authority wait makes zero invalidations and retains PostgreSQL handoff',async()=>{
  const {createPhase3ChatGateway}=require('../dist/phase3-composition');
  const admitted=await authority.admit({handshake:{auth:{proof:'worker'}}});
  const chat=new ChatService(pool,{...admitted,async requireModeration(){}});
  const id=await chat.open('relay-flag-race'),message=await chat.send(id,randomUUID(),'Synthetic retained fixture');
  await chat.softDelete(id,message.sequence,randomUUID(),'POLICY');
  const env={NODE_ENV:'test',CHAT_ACCEPTING_COMPOSITION:'true',CHAT_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',PORT:'3015',CHAT_SESSION_COOKIE_NAME:'fixture_session',CHAT_BROWSER_ORIGIN:origin,CHAT_SOCKET_ORIGINS:origin,CHAT_REDACTION_RELAY_ENABLED:'true'};
  let release,entered;const held=new Promise(resolve=>{release=resolve}),waiting=new Promise(resolve=>{entered=resolve});
  const ports={async admitCookie(){throw Error('Unused')},async current(){throw Error('Unused')},async conversation(){throw Error('Unused')},
    async requireRedactionPublication(){entered();await held}};
  const host=createPhase3ChatGateway(createServer(),pool,env,()=>true,ports);let invalidations=0;
  host.gateway.invalidateConversation=async()=>{invalidations++};
  let work;
  try{
    work=host.redactions.runOnce().then(value=>({value}),error=>({error}));
    await waiting;env.CHAT_REDACTION_RELAY_ENABLED='false';release();
    const result=await work;assert.ok(result.error,'flag revocation must reject and roll back the relay batch');
    assert.equal(invalidations,0,'no local or cross-node invalidation after gate revocation');
    const pending=await pool.query('SELECT published_at FROM chat_redaction_handoff WHERE conversation_id=$1 AND sequence=$2::bigint',[id,message.sequence]);
    assert.deepEqual(pending.rows,[{published_at:null}],'original handoff must remain pending');
  }finally{release();if(work)await work;await host.gateway.close()}
});


test('redaction refuses an unredacted projection with zero body events or raw error details', async () => {
  const a=await authority.admit({handshake:{auth:{proof:'worker'}}}),chat=new ChatService(pool,a);
  const id=await chat.open('unsafe-redaction-projection'),m=await chat.send(id,randomUUID(),'Private fixture body fixture@example.test');
  const worker=await connected(nodes[0],'worker');await ack(worker,'chat:join',{conversationId:id});
  const messages=[];worker.on('chat:message',event=>messages.push(event));
  await assert.rejects(nodes[0].gateway.invalidateConversation({conversationId:id,sequence:m.sequence}),{message:'Redaction transport unavailable'});
  assert.deepEqual(messages,[]);worker.disconnect();
});

test('remote projection failure returns a content-free negative ack and retains durable custody',async()=>{
  const {ChatRedactionHandoff}=require('../dist/redaction-handoff');
  const a=await authority.admit({handshake:{auth:{proof:'worker'}}}),chat=new ChatService(pool,{...a,async requireModeration(){}});
  const id=await chat.open('remote-redaction-failure'),m=await chat.send(id,randomUUID(),'Private retained fixture');await chat.softDelete(id,m.sequence,randomUUID(),'POLICY');
  let failure=false;const remote=await node(authority,b=>{const real=new ChatService(pool,b);return {send:real.send.bind(real),async history(...args){if(failure)throw Error('fixture@example.test Cookie=private-token');return real.history(...args)}}});
  const recipient=await connected(remote,'publisher');await ack(recipient,'chat:join',{conversationId:id});
  const events=[];recipient.on('chat:message',e=>events.push(e));failure=true;
  const relay=new ChatRedactionHandoff(pool,{assertReady(){},publish:ref=>nodes[0].gateway.invalidateConversation(ref)});
  await assert.rejects(relay.runOnce(),{message:'Redaction relay unavailable'});
  assert.deepEqual(events,[]);
  assert.equal((await pool.query('SELECT published_at FROM chat_redaction_handoff WHERE conversation_id=$1',[id])).rows[0].published_at,null);
  failure=false;const pending=(await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n;assert.equal(await relay.runOnce(),pending);recipient.disconnect();
});


test('receiver flag revocation during history lookup denies before emission and preserves pending custody',async()=>{
  const {ChatRedactionHandoff}=require('../dist/redaction-handoff');
  const a=await authority.admit({handshake:{auth:{proof:'worker'}}}),chat=new ChatService(pool,{...a,async requireModeration(){}});
  const id=await chat.open('receiver-flag-wait'),m=await chat.send(id,randomUUID(),'Private withheld fixture');await chat.softDelete(id,m.sequence,randomUUID(),'POLICY');
  let resume,enter,armed=false;const held=new Promise(r=>{resume=r}),entered=new Promise(r=>{enter=r}),env={CHAT_REDACTION_RELAY_ENABLED:'true'};
  const remote=await node(authority,b=>{const real=new ChatService(pool,b);return {send:real.send.bind(real),async history(...args){if(armed&&args[0]===id){enter();await held;}return real.history(...args)}}},()=>{assert.equal(env.CHAT_REDACTION_RELAY_ENABLED,'true')});
  const recipient=await connected(remote,'publisher');await ack(recipient,'chat:join',{conversationId:id});const events=[];recipient.on('chat:message',e=>events.push(e));armed=true;
  const relay=new ChatRedactionHandoff(pool,{assertReady(){},publish:ref=>nodes[0].gateway.invalidateConversation(ref)});
  const running=relay.runOnce();const denial=assert.rejects(running,{message:'Redaction relay unavailable'});
  try{await Promise.race([entered,running.then(()=>{throw Error('Expected recipient barrier')},()=>{throw Error('Relay failed before recipient barrier')})]);env.CHAT_REDACTION_RELAY_ENABLED='false';resume();await denial;
    assert.deepEqual(events,[]);assert.equal((await pool.query('SELECT published_at FROM chat_redaction_handoff WHERE conversation_id=$1',[id])).rows[0].published_at,null);
  }finally{resume();await denial;armed=false;env.CHAT_REDACTION_RELAY_ENABLED='true';recipient.disconnect()}
  const count=(await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n;assert.equal(await relay.runOnce(),count);
});

test('missing remote acknowledgement times out without settling and recovery replays the original tombstone',async()=>{
  const {ChatRedactionHandoff}=require('../dist/redaction-handoff');
  const a=await authority.admit({handshake:{auth:{proof:'worker'}}}),chat=new ChatService(pool,{...a,async requireModeration(){}});
  const id=await chat.open('remote-redaction-timeout'),m=await chat.send(id,randomUUID(),'Retained timeout fixture');await chat.softDelete(id,m.sequence,randomUUID(),'POLICY');
  const namespace=nodes[1].gateway.io.sockets,listeners=namespace.listeners('internal:chat:redaction');
  namespace.removeAllListeners('internal:chat:redaction');namespace.on('internal:chat:redaction',()=>{});
  const publisher={assertReady(){},publish:ref=>nodes[0].gateway.invalidateConversation(ref)};
  try{await assert.rejects(new ChatRedactionHandoff(pool,publisher).runOnce(),{message:'Redaction relay unavailable'});
    assert.equal((await pool.query('SELECT published_at FROM chat_redaction_handoff WHERE conversation_id=$1',[id])).rows[0].published_at,null);
  }finally{namespace.removeAllListeners('internal:chat:redaction');for(const listener of listeners)namespace.on('internal:chat:redaction',listener)}
  assert.equal(await new ChatRedactionHandoff(pool,publisher).runOnce(),1);
});

test("Redis client loss locks operations without writing another message", async () => {
  const worker = await connected(nodes[0], "worker");
  await ack(worker, "chat:join", { conversationId: conversation });
  const before = (await pool.query("SELECT count(*) FROM chat_message")).rows[0]
    .count;
  await nodes[0].redis.close();
  const result = await ack(worker, "chat:message", {
    conversationId: conversation,
    requestId: randomUUID(),
    text: "No fallback",
  });
  assert.equal(result.ok, false);
  assert.equal(
    (await pool.query("SELECT count(*) FROM chat_message")).rows[0].count,
    before,
  );
});
