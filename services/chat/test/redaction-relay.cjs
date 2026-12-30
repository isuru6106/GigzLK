const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { ChatRedactionHandoff } = require('../dist/redaction-handoff');
const { createPhase3ChatGateway } = require('../dist/phase3-composition');
const { ChatService } = require('../dist/chat');

const reference = { conversationId: '11111111-1111-4111-8111-111111111111', sequence: '1' };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fixturePool() {
  const statements = [];
  let released = 0;
  return { statements, get released() { return released; }, async connect() { return {
    async query(sql) { statements.push(sql); return { rows: sql.startsWith('SELECT') ? [{ conversation_id: reference.conversationId, sequence: reference.sequence }] : [], rowCount: 1 }; },
    release(discard) { released++; statements.push(discard ? "DISCARD" : "RELEASE"); },
  }; } };
}

test('relay OFF, missing and malformed flags deny before SQL, publication or transport', async () => {
  for (const flag of [undefined, 'false', 'TRUE', '1']) {
    let sql = 0, publication = 0;
    const pool = { async connect() { sql++; throw Error('Must not acquire'); } };
    const env = { NODE_ENV: 'test', PORT: '3015', CHAT_ACCEPTING_COMPOSITION: 'true', CHAT_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION', CHAT_BROWSER_ORIGIN: 'https://fixture.test', CHAT_SOCKET_ORIGINS: 'https://fixture.test', CHAT_SESSION_COOKIE_NAME: 'fixture_session', CHAT_REDACTION_RELAY_ENABLED: flag };
    const ports = { async admitCookie() { throw Error('Unused'); }, async current() { throw Error('Unused'); }, async conversation() { throw Error('Unused'); }, async requireRedactionPublication() { publication++; } };
    const host = createPhase3ChatGateway(createServer(), pool, env, () => true, ports);
    try {
      await assert.rejects(host.redactions.runOnce(), { message: 'Redaction relay unavailable' });
      await assert.rejects(host.gateway.invalidateConversation(reference), { message: 'Redaction transport unavailable' });
      let reply;
      const [receive] = host.gateway.io.sockets.listeners('internal:chat:redaction');
      receive(reference, value => { reply = value; });
      await Promise.resolve();
      assert.deepEqual(reply, { ok: false });
      assert.equal(sql, 0); assert.equal(publication, 0);
    } finally { await host.gateway.close(); }
  }
});

test('publisher timeout discards transaction, aborts custody, bounds outstanding work and ignores late completion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pool = fixturePool(), entered = deferred(), held = deferred();
  let signal, calls = 0;
  const relay = new ChatRedactionHandoff(pool, { assertReady() {}, async publish(ref, current) {
    calls++; signal = current; assert.deepEqual(ref, reference); assert.ok(Object.isFrozen(ref)); entered.resolve(); await held.promise;
  } });
  const running = relay.runOnce(); const denied = assert.rejects(running, { message: 'Redaction relay unavailable' });
  await entered.promise;
  t.mock.timers.tick(4999); assert.equal(signal.aborted, false);
  t.mock.timers.tick(1); await denied;
  assert.equal(signal.aborted, true); assert.equal(pool.released, 1);
  assert.ok(pool.statements.includes('DISCARD'));
  assert.equal(pool.statements.includes('ROLLBACK'), false, 'Expired budget cannot start cleanup SQL');
  assert.equal(pool.statements.some(s => s.startsWith('UPDATE') || s === 'COMMIT'), false);
  await assert.rejects(relay.runOnce()); assert.equal(calls, 1, 'No second non-cooperative callback while the first remains outstanding');
  held.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(pool.statements.some(s => s.startsWith('UPDATE') || s === 'COMMIT'), false, 'Late completion must not settle custody');
});

test('publisher and SQL failures expose only a fixed error, without logging private details', async t => {
  const logs = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, name, (...args) => { logs.push(args); });
  const privateDetail = 'fixture-body fixture@example.test Cookie=fixture-token https://fixture.test/#private';
  const pool = fixturePool();
  await assert.rejects(new ChatRedactionHandoff(pool, { assertReady() {}, async publish() { throw Error(privateDetail); } }).runOnce(), { message: 'Redaction relay unavailable' });
  await assert.rejects(new ChatRedactionHandoff({ async connect() { throw Error(privateDetail); } }, { assertReady() {}, async publish() {} }).runOnce(), { message: 'Redaction relay unavailable' });
  assert.equal(pool.statements.some(s => s.startsWith('UPDATE')), false);
  assert.deepEqual(logs, []);
});

// All accepting publishers and SQL controls below are isolated fixtures, not host authority.
for (const blocked of ['CONNECT', 'BEGIN', 'SELECT', 'UPDATE', 'COMMIT', 'ROLLBACK']) {
  for (const lateReject of [false, true]) {
    test('shared deadline discards blocked ' + blocked + ' and ignores late ' + (lateReject ? 'rejection' : 'completion'), async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      let resume;
      const held = new Promise((resolve, reject) => { resume = () => lateReject ? reject(Error('private fixture failure')) : resolve(); });
      const entered = deferred(), statements = [], releases = [];
      let publications = 0;
      const client = {
        async query(sql) {
          statements.push(sql);
          if (blocked === 'ROLLBACK' && sql.startsWith('SELECT')) throw Error('fixture query failure');
          if (sql.startsWith(blocked)) { entered.resolve(); await held; }
          return { rows: sql.startsWith('SELECT') ? [{conversation_id: reference.conversationId, sequence: reference.sequence}] : [], rowCount: 1 };
        },
        release(discard) { releases.push(discard); },
      };
      const pool = { async connect() { if (blocked === 'CONNECT') { entered.resolve(); await held; } return client; } };
      const relay = new ChatRedactionHandoff(pool, { assertReady() {}, async publish() { publications++; } });
      const denied = assert.rejects(relay.runOnce(), {message: 'Redaction relay unavailable'});
      await entered.promise;
      t.mock.timers.tick(4999); await Promise.resolve(); assert.deepEqual(releases, []);
      t.mock.timers.tick(1); await denied;
      assert.deepEqual(releases, blocked === 'CONNECT' ? [] : [true]);
      const before = statements.slice(), count = publications;
      resume();
      for (let i = 0; i < 12; i++) await Promise.resolve();
      assert.deepEqual(statements, before, 'Late SQL must not resume the transaction');
      assert.equal(publications, count, 'Late SQL cannot publish');
      assert.deepEqual(releases, blocked === 'CONNECT' && lateReject ? [] : [true]);
      if (blocked === 'COMMIT') assert.equal(statements.includes('ROLLBACK'), false, 'Unknown commit must not be called rolled back');
    });
  }
}

test('SQL and publication share one budget; publication cannot reset the elapsed SQL deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sqlEntered = deferred(), sqlHeld = deferred(), publicationEntered = deferred(), publicationHeld = deferred();
  const releases = []; let signal;
  const pool = { async connect() { return {
    async query(sql) {
      if (sql.startsWith('SELECT')) { sqlEntered.resolve(); await sqlHeld.promise; }
      return {rows: sql.startsWith('SELECT') ? [{conversation_id: reference.conversationId, sequence: reference.sequence}] : [], rowCount: 1};
    }, release(discard) { releases.push(discard); },
  }; } };
  const relay = new ChatRedactionHandoff(pool, { assertReady() {}, async publish(_ref, current) { signal = current; publicationEntered.resolve(); await publicationHeld.promise; } });
  const denied = assert.rejects(relay.runOnce()); await sqlEntered.promise;
  t.mock.timers.tick(4000); sqlHeld.resolve(); await publicationEntered.promise;
  t.mock.timers.tick(999); assert.equal(signal.aborted, false);
  t.mock.timers.tick(1); await denied; assert.equal(signal.aborted, true); assert.deepEqual(releases, [true]);
  publicationHeld.resolve();
});

async function withDatabase(run) {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname)); assert.equal(url.pathname, '/gigzlk_chat');
  const admin = new Pool({ connectionString: url.href }), schema = 'relay_' + randomUUID().replaceAll('-', ''); let pool;
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new Pool({ connectionString: url.href, options: '-c search_path=' + schema });
    for (const file of ['001_chat.sql', '002_read_and_moderation.sql', '003_redaction_handoff.sql']) await pool.query(readFileSync('migrations/' + file, 'utf8'));
    const authority = { async verify() { return { serviceId: 'synthetic', accountId: 'worker' }; }, async requireConversation(_p, assignmentId) { return { assignmentId, workerId: 'worker', publisherId: 'publisher' }; }, async requireModeration() {} };
    const chat = new ChatService(pool, authority), id = await chat.open('relay-fixture');
    const messages = [];
    for (let i = 0; i < 2; i++) { const m = await chat.send(id, randomUUID(), 'Private synthetic fixture'); await chat.softDelete(id, m.sequence, randomUUID(), 'POLICY'); messages.push(m); }
    await run(pool, id, chat, messages);
  } finally { if (pool) await pool.end(); await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await admin.end(); }
}

test('PostgreSQL concurrent skip-locked delivery may reorder, but replay settles each immutable tombstone once', async () => {
  await withDatabase(async (pool, id, chat, messages) => {
    const entered = deferred(), held = deferred(), seen = [];
    const first = new ChatRedactionHandoff(pool, { assertReady() {}, async publish(ref) { entered.resolve(); await held.promise; seen.push(ref); } });
    const second = new ChatRedactionHandoff(pool, { assertReady() {}, async publish(ref) { seen.push(ref); } });
    const waiting = first.runOnce(1);
    try { await entered.promise; assert.equal(await second.runOnce(), 1); assert.equal(seen[0].sequence, messages[1].sequence); }
    finally { held.resolve(); }
    assert.equal(await waiting, 1); assert.equal(await second.runOnce(), 0);
    assert.deepEqual(seen.map(r => Object.keys(r).sort()), [['conversationId', 'sequence'], ['conversationId', 'sequence']]);
    assert.ok(seen.every(r => r.conversationId === id));
    assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NOT NULL')).rows[0].n, 2);
    assert.ok((await chat.history(id)).every(m => m.body === null && m.deleted));
  });
});

test('PostgreSQL settlement failure preserves pending custody and retries only the original references', async () => {
  await withDatabase(async (pool) => {
    const seen = [], relay = new ChatRedactionHandoff(pool, { assertReady() {}, async publish(ref) { seen.push(ref); } });
    await pool.query("CREATE FUNCTION relay_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private fixture error'; END $$");
    await pool.query('CREATE TRIGGER relay_failure BEFORE UPDATE ON chat_redaction_handoff FOR EACH ROW EXECUTE FUNCTION relay_failure()');
    try { await assert.rejects(relay.runOnce(), { message: 'Redaction relay unavailable' }); }
    finally { await pool.query('DROP TRIGGER relay_failure ON chat_redaction_handoff'); }
    assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n, 2);
    assert.equal(await relay.runOnce(), 2);
    assert.deepEqual(seen[0], seen[1]);
    assert.equal(await relay.runOnce(), 0);
  });
});

for (const committed of [false, true]) {
  test('PostgreSQL uncertain COMMIT reconciles original custody after ' + (committed ? 'committed' : 'aborted') + ' outcome', async () => {
    await withDatabase(async pool => {
      // Fixture withholds only the COMMIT response, after a real server outcome.
      const entered = deferred(), held = deferred(), seen = [], releases = [];
      let first = true;
      const wrapped = { async connect() {
        const client = await pool.connect();
        if (!first) return client;
        first = false;
        return {
          async query(sql, values) {
            if (sql !== 'COMMIT') return client.query(sql, values);
            await client.query(committed ? 'COMMIT' : 'ROLLBACK');
            entered.resolve(); await held.promise;
            return {rows: [], rowCount: 0};
          },
          release(discard) { releases.push(discard); client.release(discard); },
        };
      } };
      const fixturePublisher = { assertReady() {}, async publish(ref) { seen.push(ref); } };
      const relay = new ChatRedactionHandoff(wrapped, fixturePublisher);
      const running = relay.runOnce(); const denied = assert.rejects(running);
      await entered.promise;
      // This test intentionally uses the real five-second deadline, not a fake DB clock.
      await denied;
      assert.deepEqual(releases, [true]);
      const originals = seen.slice(); assert.equal(originals.length, 2);
      const pending = await pool.query('SELECT conversation_id,sequence::text FROM chat_redaction_handoff WHERE published_at IS NULL ORDER BY sequence');
      assert.equal(pending.rows.length, committed ? 0 : 2);
      assert.equal(await relay.runOnce(), committed ? 0 : 2);
      if (!committed) assert.deepEqual(seen.slice(2), originals, 'Replay retains the exact original reference');
      held.resolve(); await Promise.resolve(); await Promise.resolve();
      assert.equal(await relay.runOnce(), 0);
      assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff')).rows[0].n, 2, 'No replacement custody');
    });
  });
}

test('PostgreSQL blocked SELECT expires within the shared deadline and cannot publish after unlock', async () => {
  await withDatabase(async pool => {
    const locker = await pool.connect(), entered = deferred(), releases = [];
    let publications = 0;
    try {
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE chat_redaction_handoff IN ACCESS EXCLUSIVE MODE');
      const wrapped = { async connect() {
        const client = await pool.connect();
        return {
          query(sql, values) { if (sql.startsWith('SELECT')) entered.resolve(); return client.query(sql, values); },
          release(discard) { releases.push(discard); client.release(discard); },
        };
      } };
      const relay = new ChatRedactionHandoff(wrapped, { assertReady() {}, async publish() { publications++; } });
      const denied = assert.rejects(relay.runOnce(), {message: 'Redaction relay unavailable'});
      await entered.promise; await denied;
      assert.deepEqual(releases, [true]);
      await locker.query('ROLLBACK');
      assert.equal(publications, 0);
      assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n, 2);
      assert.equal(await relay.runOnce(), 2);
      assert.equal(publications, 2);
    } finally { await locker.query('ROLLBACK'); locker.release(); }
  });
});
