// Isolated synthetic authority drills only. No runtime grant or relay flag is enabled.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer: httpServer } = require('node:http');
const { createServer: tcpServer, connect: tcpConnect } = require('node:net');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');
const { io } = require('socket.io-client');
const { NestFactory } = require('@nestjs/core');
const { ChatService } = require('../dist/chat');
const { ChatHttpModule } = require('../dist/chat-http.module');
const { ChatSocketGateway, connectSocketRedis } = require('../dist/socket-gateway');
const { ChatRedactionHandoff } = require('../dist/redaction-handoff');
const origin = 'https://relay-recovery.fixture.invalid';
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function until(predicate, message, budget = 4000) {
  const end = Date.now() + budget;
  while (!(await predicate())) { assert.ok(Date.now() < end, message); await delay(20); }
}
async function withFixture(run) {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname)); assert.equal(url.pathname, '/gigzlk_chat');
  const redisUrl = new URL(process.env.CHAT_TEST_REDIS_URL);
  assert.equal(redisUrl.protocol, 'redis:'); assert.ok(['127.0.0.1', 'localhost'].includes(redisUrl.hostname));
  const admin = new Pool({ connectionString: url.href });
  const schema = 'relay_recovery_' + randomUUID().replaceAll('-', '');
  const pools = [], nodes = [], sockets = [], proxies = [];
  const allowed = new Set(['worker', 'publisher']);
  let admissions = 0;
  function authority(account) {
    // Synthetic account/session/action/moderation assertions; not reviewed live authority.
    const check = () => { assert.ok(allowed.has(account), 'Synthetic authority denied'); };
    return {
      async verify() { check(); return { serviceId: 'synthetic-recovery-fixture', accountId: account }; },
      async requireConversation(_principal, assignmentId) { check(); return {assignmentId, workerId: 'worker', publisherId: 'publisher'}; },
      async requireModeration() { check(); },
    };
  }
  function makePool(extra = {}) {
    const pool = new Pool({connectionString: url.href, options: '-c search_path=' + schema, ...extra});
    pools.push(pool); return pool;
  }
  let pool;
  async function node(options = {}) {
    const historyPool = options.pool || pool;
    const redis = await connectSocketRedis(options.redisUrl || redisUrl.href);
    const server = httpServer((_request, response) => response.writeHead(404).end());
    const socketAuthority = {
      async admit(socket) { admissions++; return authority(socket.handshake.auth.fixtureAccount); },
      async notification() { throw Error('Synthetic notification denied'); },
    };
    const ready = () => { assert.equal(redis.ready(), true, 'Synthetic Redis readiness'); options.guard?.(); };
    const gateway = new ChatSocketGateway(server, socketAuthority, a => new ChatService(historyPool, a), [origin], () => redis.ready(), ready);
    gateway.io.adapter(redis.adapter);
    const host = {gateway, redis, closed: false, ready};
    nodes.push(host);
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    host.url = 'http://127.0.0.1:' + server.address().port;
    // The returning host's real HTTP history controller re-fetches current DB projections.
    host.http = await NestFactory.create(ChatHttpModule.withOptions(historyPool, {
      forRequest(request) { return authority(request.headers['x-synthetic-account']); },
    }), {logger: false});
    await host.http.listen(0, '127.0.0.1'); host.historyUrl = await host.http.getUrl();
    host.close = async () => {
      if (host.closed) return;
      host.closed = true;
      await gateway.close(); await redis.close(); await host.http.close();
    };
    return host;
  }
  async function client(host, account = 'publisher') {
    const socket = io(host.url, {transports:['websocket'], forceNew:true, reconnection:false, timeout:2000,
      extraHeaders:{Origin:origin}, auth:{fixtureAccount:account}});
    sockets.push(socket); await once(socket, 'connect'); return socket;
  }
  async function history(host, id, account = 'publisher') {
    const response = await fetch(host.historyUrl + '/internal/v1/chat/conversations/' + id + '/messages?after=0', {
      headers:{'x-synthetic-account':account}, signal:AbortSignal.timeout(3000), redirect:'manual',
    });
    return {status:response.status, rows:await response.json()};
  }
  async function tombstone(chat, id) {
    const message = await chat.send(id, randomUUID(), 'Retained synthetic content - must never reappear');
    await chat.softDelete(id, message.sequence, randomUUID(), 'POLICY');
    return Object.freeze({conversationId:id, sequence:message.sequence});
  }
  function relay(host, relayPool = pool) {
    return new ChatRedactionHandoff(relayPool, {assertReady:host.ready,
      publish:(ref, signal) => host.gateway.invalidateConversation(ref, () => {signal.throwIfAborted(); host.ready();})});
  }
  async function discovery(host, count) { await until(async () => await host.gateway.io.sockets.adapter.serverCount() === count, 'Expected discovered-node count'); }
  async function faultProxy() {
    let online = true;
    const peers = new Set();
    const server = tcpServer(incoming => {
      if (!online) { incoming.destroy(); return; }
      const outgoing = tcpConnect({host:redisUrl.hostname, port:Number(redisUrl.port || 6379)});
      peers.add(incoming); peers.add(outgoing);
      const close = () => { incoming.destroy(); outgoing.destroy(); peers.delete(incoming); peers.delete(outgoing); };
      incoming.on('error', close); outgoing.on('error', close);
      incoming.on('close', close); outgoing.on('close', close);
      incoming.pipe(outgoing).pipe(incoming);
    });
    server.listen(0, '127.0.0.1'); await once(server,'listening');
    const proxy = {url:'redis://127.0.0.1:' + server.address().port,
      cut() { online=false; for (const peer of peers) peer.destroy(); },
      restore() { online=true; },
      async close() { proxy.cut(); await new Promise(resolve => server.close(resolve)); },
    };
    proxies.push(proxy); return proxy;
  }
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    pool = makePool();
    for (const file of ['001_chat.sql','002_read_and_moderation.sql','003_redaction_handoff.sql']) await pool.query(readFileSync('migrations/' + file,'utf8'));
    const chat = new ChatService(pool, authority('worker'));
    const id = await chat.open('synthetic-recovery-' + randomUUID());
    await run({pool, makePool, node, client, history, chat, id, allowed, relay, discovery, tombstone, faultProxy,
      get admissions() {return admissions;}});
  } finally {
    for (const socket of sockets) socket.disconnect();
    for (const host of nodes) await host.close();
    for (const proxy of proxies) await proxy.close();
    for (const owned of pools) await owned.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await admin.end();
  }
}
const join = (socket, id) => socket.timeout(3000).emitWithAck('chat:join', {conversationId:id});
function masked(rows, ref) {
  const message = rows.find(row => row.sequence === ref.sequence);
  assert.ok(message); assert.equal(message.body, null); assert.equal(message.deleted, true);
  assert.equal(JSON.stringify(rows).includes('Retained synthetic content'), false);
}

test('offline/rolling gateway replacement fetches current tombstones; discovered ACK is not offline/browser receipt', async () => {
  await withFixture(async f => {
    const a = await f.node(), b = await f.node(), c = await f.node();
    await f.discovery(a,3);
    const oldUid = b.gateway.io.sockets.adapter.uid;
    const offlineBrowser = await f.client(b); assert.equal((await join(offlineBrowser,f.id)).ok,true);
    let offlineEvents=0; offlineBrowser.on('chat:message',()=>offlineEvents++);
    await b.close(); await f.discovery(a,2);
    const ref=await f.tombstone(f.chat,f.id);
    assert.equal(await f.relay(a).runOnce(),1);
    assert.equal(offlineEvents,0,'Settled ACKs do not establish offline/browser receipt');
    const replacement=await f.node(); await f.discovery(a,3);
    assert.notEqual(replacement.gateway.io.sockets.adapter.uid,oldUid);
    const before=f.admissions, returning=await f.client(replacement); assert.equal((await join(returning,f.id)).ok,true);
    assert.ok(f.admissions>before,'Replacement requires new synthetic admission');
    const fresh=await f.history(replacement,f.id); assert.equal(fresh.status,200); masked(fresh.rows,ref);
    assert.equal(await f.relay(a).runOnce(),0,'Returning node cannot reopen a settled handoff');
    // Roll another node while one stays up; retain SQL source truth across replacement.
    await c.close(); const rolled=await f.node(); await f.discovery(a,3);
    masked((await f.history(rolled,f.id)).rows,ref);
    f.allowed.delete('publisher');
    const denied=await f.history(rolled,f.id); assert.equal(denied.status,503);
    assert.equal(JSON.stringify(denied.rows).includes('Retained synthetic content'),false);
  });
});

test('Redis connection outage latches old hosts denied; fresh connections and admission recover original pending custody', async () => {
  await withFixture(async f => {
    const proxy=await f.faultProxy(), a=await f.node({redisUrl:proxy.url}), b=await f.node({redisUrl:proxy.url});
    await f.discovery(a,2);
    const socket=await f.client(b); await join(socket,f.id);
    const ref=await f.tombstone(f.chat,f.id);
    proxy.cut(); await until(()=>!a.redis.ready()&&!b.redis.ready(),'Redis loss must latch denial');
    await assert.rejects(f.relay(a).runOnce(),{message:'Redaction relay unavailable'});
    assert.equal((await f.pool.query('SELECT published_at FROM chat_redaction_handoff')).rows[0].published_at,null);
    const before=(await f.pool.query('SELECT count(*)::int n FROM chat_message')).rows[0].n;
    const denied=await socket.timeout(3000).emitWithAck('chat:message',{conversationId:f.id,requestId:randomUUID(),text:'Synthetic outage write must deny'});
    assert.equal(denied.ok,false);
    assert.equal((await f.pool.query('SELECT count(*)::int n FROM chat_message')).rows[0].n,before);
    proxy.restore();
    assert.equal(a.redis.ready(),false); assert.equal(b.redis.ready(),false,'No automatic reconnect policy is invented');
    await a.close(); await b.close();
    const freshA=await f.node({redisUrl:proxy.url}), freshB=await f.node({redisUrl:proxy.url}); await f.discovery(freshA,2);
    const recipient=await f.client(freshB); await join(recipient,f.id);
    const delivery=once(recipient,'chat:message');
    assert.equal(await f.relay(freshA).runOnce(),1);
    const [event]=await delivery; masked([event.message],ref);
    masked((await f.history(freshB,f.id)).rows,ref);
  });
});

for (const mode of ['missing','negative']) test(mode + ' discovered-node ACK retains custody until original-reference recovery', async () => {
  await withFixture(async f => {
    const a=await f.node(), b=await f.node(); await f.discovery(a,2);
    const ref=await f.tombstone(f.chat,f.id);
    const namespace=b.gateway.io.sockets, listeners=namespace.listeners('internal:chat:redaction');
    namespace.removeAllListeners('internal:chat:redaction');
    namespace.on('internal:chat:redaction',(_ref,reply)=>{if(mode==='negative')reply({ok:false});});
    try {
      await assert.rejects(f.relay(a).runOnce(),{message:'Redaction relay unavailable'});
      assert.equal((await f.pool.query('SELECT published_at FROM chat_redaction_handoff')).rows[0].published_at,null);
    } finally {
      namespace.removeAllListeners('internal:chat:redaction'); for(const listener of listeners)namespace.on('internal:chat:redaction',listener);
    }
    assert.equal(await f.relay(a).runOnce(),1); masked((await f.history(b,f.id)).rows,ref);
    assert.equal(await f.relay(a).runOnce(),0);
  });
});

test('concurrent relay workers preserve distinct immutable references after gateway replacement', async () => {
  await withFixture(async f => {
    const a=await f.node(), b=await f.node(); await f.discovery(a,2);
    await b.close(); await f.node(); await f.discovery(a,2);
    const one=await f.tombstone(f.chat,f.id), two=await f.tombstone(f.chat,f.id);
    const entered=deferred(), held=deferred(), seen=[];
    const first=new ChatRedactionHandoff(f.pool,{assertReady:a.ready,async publish(ref,signal){entered.resolve();await held.promise;signal.throwIfAborted();seen.push(ref);await a.gateway.invalidateConversation(ref);}});
    const running=first.runOnce(1);
    try {
      await entered.promise; assert.equal(await f.relay(a).runOnce(1),1);
    } finally {held.resolve();}
    assert.equal(await running,1); assert.equal(await f.relay(a).runOnce(),0);
    assert.deepEqual(seen,[one]);
    assert.equal((await f.pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NOT NULL')).rows[0].n,2);
    const rows=await f.chat.history(f.id); masked(rows,one);masked(rows,two);
  });
});

for (const committed of [false,true]) test('uncertain COMMIT ' + (committed?'committed':'aborted') + ' outcome survives replacement using original references', async () => {
  await withFixture(async f => {
    const a=await f.node(), b=await f.node(); await f.discovery(a,2);
    const ref=await f.tombstone(f.chat,f.id), entered=deferred(), held=deferred(), releases=[];
    const wrapped={async connect(){const client=await f.pool.connect();return {
      async query(sql,values){if(sql!=='COMMIT')return client.query(sql,values);await client.query(committed?'COMMIT':'ROLLBACK');entered.resolve();await held.promise;return {rows:[],rowCount:0};},
      release(discard){releases.push(discard);client.release(discard);},
    };}};
    const pending=f.relay(a,wrapped).runOnce();const denied=assert.rejects(pending,{message:'Redaction relay unavailable'});
    try {
      await entered.promise; await denied; assert.deepEqual(releases,[true]);
      await b.close(); const replacement=await f.node(); await f.discovery(a,2);
      assert.equal(await f.relay(a).runOnce(),committed?0:1);
      masked((await f.history(replacement,f.id)).rows,ref);
      assert.equal((await f.pool.query('SELECT count(*)::int n FROM chat_redaction_handoff')).rows[0].n,1);
    } finally {held.resolve();await denied;}
  });
});

for (const capacity of [1,3]) test('recipient-history pool capacity ' + capacity + ' bounds starvation without losing original handoff', async () => {
  await withFixture(async f => {
    // Fixture-only limits; no production pool sizing is selected by this drill.
    const shared=f.makePool({max:capacity,connectionTimeoutMillis:200});
    const a=await f.node({pool:shared}), b=await f.node({pool:shared}); await f.discovery(a,2);
    const recipient=await f.client(a); await join(recipient,f.id);
    const ref=await f.tombstone(f.chat,f.id);
    if(capacity===1){
      await assert.rejects(f.relay(a,shared).runOnce(),{message:'Redaction relay unavailable'});
      assert.equal((await f.pool.query('SELECT published_at FROM chat_redaction_handoff')).rows[0].published_at,null);
      assert.equal(shared.waitingCount,0,'History acquisition is bounded, not abandoned forever');
      const independent=await f.node(); await f.discovery(b,3);
      assert.equal(await f.relay(independent).runOnce(),1,'Separate relay connection restores safe progress');
    } else {
      const delivery=once(recipient,'chat:message');assert.equal(await f.relay(a,shared).runOnce(),1);
      masked([(await delivery)[0].message],ref);
    }
    masked((await f.history(b,f.id)).rows,ref);
  });
});

test('fixture PostgreSQL statement/lock bounds fail closed then recover original custody', async () => {
  await withFixture(async f => {
    const a=await f.node(), b=await f.node(); await f.discovery(a,2);
    const ref=await f.tombstone(f.chat,f.id);
    const bounded=f.makePool({max:2,options:f.pool.options.options+' -c statement_timeout=350ms -c lock_timeout=150ms'});
    const settings=(await bounded.query("SELECT current_setting('statement_timeout') AS statement,current_setting('lock_timeout') AS lock")).rows[0];
    assert.deepEqual(settings,{statement:'350ms',lock:'150ms'});
    let lockCode;
    const observed={async connect(){const client=await bounded.connect();return {
      async query(sql,values){try{return await client.query(sql,values);}catch(error){lockCode=error.code;throw error;}},
      release:discard=>client.release(discard),
    };}};
    const locker=await f.pool.connect();
    try {
      await locker.query('BEGIN'); await locker.query('LOCK TABLE chat_redaction_handoff IN ACCESS EXCLUSIVE MODE');
      await assert.rejects(f.relay(a,observed).runOnce(),{message:'Redaction relay unavailable'});
      assert.equal(lockCode,'55P03','PostgreSQL lock_timeout must cause the bounded denial');
    } finally {await locker.query('ROLLBACK');locker.release();}
    assert.equal((await f.pool.query('SELECT published_at FROM chat_redaction_handoff')).rows[0].published_at,null);
    // Delay only the actual recipient-history projection query in a fixture port.
    // PostgreSQL statement_timeout, not a larger gateway budget, cancels it.
    let slowHistory=false, timeoutCode;
    const historyPool={
      async query(sql,values){
        if(slowHistory && sql.startsWith('SELECT m.sequence')) {
          try {await bounded.query('SELECT pg_sleep(2)');} catch(error){timeoutCode=error.code;throw error;}
        }
        return bounded.query(sql,values);
      },
      connect:()=>bounded.connect(),
    };
    const recipientNode=await f.node({pool:historyPool});await f.discovery(a,3);
    const recipient=await f.client(recipientNode);await join(recipient,f.id);
    let emitted=0;recipient.on('chat:message',()=>emitted++);slowHistory=true;
    await assert.rejects(f.relay(a,bounded).runOnce(),{message:'Redaction relay unavailable'});
    assert.equal(timeoutCode,'57014');assert.equal(emitted,0);
    assert.equal((await f.pool.query('SELECT published_at FROM chat_redaction_handoff')).rows[0].published_at,null);
    slowHistory=false;
    assert.equal(await f.relay(a,bounded).runOnce(),1);masked((await f.history(b,f.id)).rows,ref);
  });
});
