import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { PostgresAdmissionCustody, type CustodyTransactionContext, type CustodyTransactionHooks } from './postgres-admission-custody.ts';
import { prepared } from './test-model.ts';
import { PostgresAdmissionCustody as CompositionCustody } from './jnp-deadline.ts';

// Driver doubles establish callback order only; real PostgreSQL coverage is separate.
function fixture(fault?: string, gates?: { entry?: () => Promise<void>; settlement?: () => Promise<void>; remainingMs?: () => number; acquisition?: () => Promise<void>; acquired?: () => void }) {
  const events: string[] = [];
  const queryLimits: number[] = [];
  let context: CustodyTransactionContext | undefined;
  const hooks: CustodyTransactionHooks = {
    remainingMs: gates?.remainingMs,
    afterRowLock() { events.push('locked'); if (fault === 'lock') throw Error('Expired'); },
    beforeFinalMutation() { events.push('mutation'); if (fault === 'mutation') throw Error('Expired'); },
    beforeCommit() { events.push('precommit'); if (fault === 'precommit') throw Error('Expired'); if (fault === 'async-precommit') return Promise.reject(Error('Not local')); },
    settleTransaction(kind) { events.push(kind); if (fault === 'journal') throw Error('Journal unavailable'); return gates?.settlement?.(); },
    afterCommit() { events.push('disclosure'); if (fault === 'late') throw Error('Late commit'); },
    uncertain() { events.push('uncertain'); },
  };
  const client = {
    async query(input: string | { text: string; query_timeout?: number }) {
      const sql = typeof input === 'string' ? input : input.text;
      if (typeof input !== 'string') queryLimits.push(input.query_timeout!);
      events.push(sql);
      if (sql === 'COMMIT' && fault === 'ack') throw Error('Lost commit acknowledgement');
      if (sql === 'ROLLBACK' && fault === 'rollback') throw Error('Lost rollback acknowledgement');
      if (sql.startsWith('INSERT') && fault === 'rollback') throw Error('Write failed');
      const rows = sql.includes('FROM bff_admission_control') ? [{ epoch: prepared.bffEpoch, max_records: 100 }] :
        sql.includes('count(*)') ? [{ n: 0 }] : [];
      return { rows, command: sql === 'COMMIT' || sql === 'ROLLBACK' ? sql : 'SELECT' };
    },
    release(destroy: boolean) { events.push('release:' + destroy); },
  };
  const pool = { options: { max: 1, connectionTimeoutMillis: 100, query_timeout: 900 },
    async connect() { events.push('acquire'); await gates?.acquisition?.(); gates?.acquired?.(); return client; } } as unknown as Pool;
  const custody = new PostgresAdmissionCustody(pool,
    { acquireMs: 100, transactionMs: 1000, statementMs: 500, lockMs: 100, leaseMs: 1000, maxInFlight: 1 },
    { assertCurrent() {} }, { enterTransaction(input) { events.push('enter'); context = input; return gates?.entry ? gates.entry().then(() => hooks) : hooks; } });
  return { custody, events, hooks, queryLimits, context: () => context };
}

test('custody lifecycle enters before acquisition and validates locks, final mutation and immediate pre-COMMIT', async () => {
  assert.equal(CompositionCustody, PostgresAdmissionCustody, '#295 hook loader discovers the actual domain adapter');
  const f = fixture();
  assert.equal(await f.custody.reserve(prepared), 'RESERVED');
  assert.deepEqual(f.events.slice(0, 2), ['enter', 'acquire']);
  assert.ok(f.events.indexOf('locked') > f.events.findIndex(v => v.includes('FOR UPDATE')));
  assert.equal(f.events[f.events.findIndex(v => v.startsWith('INSERT')) - 1], 'mutation');
  assert.deepEqual(f.events.slice(-5), ['precommit', 'COMMIT', 'COMMIT_CONFIRMED', 'disclosure', 'release:false']);
  assert.ok(Object.isFrozen(f.context())); assert.ok(Object.isFrozen(f.context()!.binding));
  assert.equal(f.context()!.operation, 'reserve'); assert.equal(f.context()!.binding.operationId, prepared.operationId);
  assert.deepEqual(f.custody.capacity(), { inFlight: 0, quarantined: 0 });
});
test('custody lifecycle records a known late commit while withholding success without claiming rollback', async () => {
  const f = fixture('late'); await assert.rejects(f.custody.reserve(prepared));
  assert.ok(f.events.includes('COMMIT_CONFIRMED')); assert.ok(!f.events.includes('ROLLBACK'));
  assert.ok(!f.events.includes('uncertain'));
  assert.deepEqual(f.custody.capacity(), { inFlight: 0, quarantined: 0 });
});

test('custody awaits durable entry before acquiring a business connection', async () => {
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(undefined, { entry: () => held }), pending = f.custody.reserve(prepared);
  await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(f.events, ['enter']);
  release(); assert.equal(await pending, 'RESERVED');
});
test('synchronous custody entry captures its original methods before the first asynchronous yield', async () => {
  const f = fixture(), pending = f.custody.reserve(prepared);
  Object.defineProperty(f.hooks, 'beforeCommit', { value() { throw Error('Replaced capability'); } });
  assert.equal(await pending, 'RESERVED'); assert.ok(f.events.includes('precommit'));
});
test('custody awaits post-COMMIT journal settlement before disclosure and capacity release', async () => {
  let reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(undefined, { settlement: async () => { reached(); await held; } }), pending = f.custody.reserve(prepared);
  await entered; assert.ok(f.events.includes('COMMIT')); assert.ok(!f.events.includes('disclosure')); assert.equal(f.custody.capacity().inFlight, 1);
  release(); assert.equal(await pending, 'RESERVED'); assert.equal(f.custody.capacity().inFlight, 0);
});
test('rejected awaited settlement retains custody quarantine without misleading rollback', async () => {
  const f = fixture(undefined, { settlement: () => Promise.reject(Error('Journal unavailable')) });
  await assert.rejects(f.custody.reserve(prepared)); assert.ok(f.events.includes('COMMIT')); assert.ok(!f.events.includes('ROLLBACK'));
  assert.ok(f.events.includes('uncertain')); assert.equal(f.custody.capacity().quarantined, 1);
});
test('async pre-COMMIT authority rejects before SQL submission and confirms rollback', async () => {
  const f = fixture('async-precommit'); await assert.rejects(f.custody.reserve(prepared));
  assert.ok(!f.events.includes('COMMIT')); assert.ok(f.events.includes('ROLLBACK_CONFIRMED'));
});
test('bounded custody queries use current permit-minus-margin rather than static statement limits', async () => {
  const f = fixture(undefined, { remainingMs: () => 120 }); assert.equal(await f.custody.reserve(prepared), 'RESERVED');
  assert.ok(f.queryLimits.length > 0); assert.ok(f.queryLimits.every(n => n > 0 && n <= 120));
});
test('phase expiry during native acquisition never submits BEGIN and retains capacity until acquisition settles', async () => {
  let release!: () => void, remaining = 100; const held = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(undefined, { remainingMs: () => remaining, acquisition: () => held });
  const pending = assert.rejects(f.custody.reserve(prepared)); await new Promise(resolve => setImmediate(resolve));
  remaining = 0; assert.equal(f.custody.capacity().inFlight, 1); assert.ok(!f.events.includes('BEGIN'));
  release(); await pending; assert.ok(!f.events.includes('BEGIN')); assert.ok(f.events.includes('NOT_STARTED'));
  assert.equal(f.custody.capacity().inFlight, 0);
});
test('bounded custody never admits an async budget getter as local authority', async () => {
  const f = fixture(undefined, { remainingMs: (() => Promise.reject(Error('Not a local snapshot'))) as unknown as () => number });
  await assert.rejects(f.custody.reserve(prepared)); assert.ok(!f.events.includes('acquire')); assert.ok(!f.events.includes('BEGIN'));
});
for (const fault of ['lock', 'mutation', 'precommit']) test(`custody lifecycle ${fault} denial confirms rollback without submitting COMMIT`, async () => {
  const f = fixture(fault); await assert.rejects(f.custody.reserve(prepared));
  assert.ok(!f.events.includes('COMMIT')); assert.ok(f.events.includes('ROLLBACK_CONFIRMED'));
  assert.deepEqual(f.custody.capacity(), { inFlight: 0, quarantined: 0 });
});
for (const fault of ['ack', 'rollback', 'journal']) test(`custody lifecycle ${fault} uncertainty retains fencing and local capacity`, async () => {
  const f = fixture(fault); await assert.rejects(f.custody.reserve(prepared));
  assert.ok(f.events.includes('uncertain'));
  if (fault !== 'rollback') assert.ok(!f.events.includes('ROLLBACK'), 'ROLLBACK cannot disprove submitted COMMIT');
  assert.deepEqual(f.custody.capacity(), { inFlight: 1, quarantined: 1 });
  await assert.rejects(f.custody.reserve(prepared)); assert.equal(f.events.filter(e => e === 'enter').length, 1);
});
