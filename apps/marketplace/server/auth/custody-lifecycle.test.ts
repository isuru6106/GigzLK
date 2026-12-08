import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { PostgresAdmissionCustody, type CustodyTransactionContext, type CustodyTransactionHooks } from './postgres-admission-custody.ts';
import { prepared } from './test-model.ts';
import { PostgresAdmissionCustody as CompositionCustody } from './jnp-deadline.ts';

// Driver doubles establish callback order only; real PostgreSQL coverage is separate.
function fixture(fault?: string) {
  const events: string[] = [];
  let context: CustodyTransactionContext | undefined;
  const hooks: CustodyTransactionHooks = {
    afterRowLock() { events.push('locked'); if (fault === 'lock') throw Error('Expired'); },
    beforeFinalMutation() { events.push('mutation'); if (fault === 'mutation') throw Error('Expired'); },
    beforeCommit() { events.push('precommit'); if (fault === 'precommit') throw Error('Expired'); },
    settleTransaction(kind) { events.push(kind); if (fault === 'journal') throw Error('Journal unavailable'); },
    afterCommit() { events.push('disclosure'); if (fault === 'late') throw Error('Late commit'); },
    uncertain() { events.push('uncertain'); },
  };
  const client = {
    async query(sql: string) {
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
    async connect() { events.push('acquire'); return client; } } as unknown as Pool;
  const custody = new PostgresAdmissionCustody(pool,
    { acquireMs: 100, transactionMs: 1000, statementMs: 500, lockMs: 100, leaseMs: 1000, maxInFlight: 1 },
    { assertCurrent() {} }, { enterTransaction(input) { events.push('enter'); context = input; return hooks; } });
  return { custody, events, hooks, context: () => context };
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
