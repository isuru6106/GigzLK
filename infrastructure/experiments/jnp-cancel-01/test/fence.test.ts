import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExperimentFence, type Entry } from '../src/fence.ts';
import { protectedTransaction, Unconfirmed } from '../src/transaction.ts';
import type { PoolClient } from 'pg';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';

const identity = (operationId = 'original', invocationId = 'invoke', ownerFence = 1) => ({ operationId, invocationId, ownerFence });
function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), 'jnp-fence-unit-')), 'authority.sqlite');
  let time = 0;
  const fence = new ExperimentFence(file, 'JNP-CANCEL-01', 'epoch1', () => time, true);
  return { fence, file, set: (v: number) => { time = v; }, now: () => time };
}
const proof = Object.freeze({ kind: 'ROLLBACK_CONFIRMED' as const, evidenceId: 'confirmed:1' });
test('old persisted key format fails closed without changing or deleting uncertain evidence', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'jnp-legacy-')), 'legacy.sqlite');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE entries(operationId TEXT,state TEXT); INSERT INTO entries VALUES('old-worker-dependent-key','UNCERTAIN')"); old.close();
  const before = readFileSync(file);
  assert.throws(() => new ExperimentFence(file, 'JNP-CANCEL-01', 'epoch1'), /Legacy JNP fence state/);
  assert.throws(() => new ExperimentFence(file, 'JNP-CANCEL-01', 'epoch1', () => 0, true), /Legacy JNP fence state/);
  assert.deepEqual(readFileSync(file), before);
});
test('reconstruction never recreates missing authority without explicit disposable bootstrap', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'jnp-missing-')), 'missing.sqlite');
  assert.throws(() => new ExperimentFence(file, 'JNP-CANCEL-01', 'epoch1'));
});
test('parallel worker entry/restore race has no check-then-act opening', async () => {
  const f = fixture(); f.fence.close();
  const workers: Worker[] = [];
  for (const action of ['entry', 'transition']) {
    const worker = new Worker(new URL('./race-worker.ts', import.meta.url), { workerData: { file: f.file, action } });
    workers.push(worker); await once(worker, 'message');
  }
  const results = workers.map(worker => once(worker, 'message'));
  workers.forEach(worker => worker.postMessage('go'));
  const success = (await Promise.all(results)).map(([value]) => value);
  assert.notDeepEqual(success, [true, true]);
  await Promise.all(workers.map(worker => worker.terminate()));
});
test('entry wins versus transition: active and uncertain entries block all store instances', () => {
  const f = fixture(), second = new ExperimentFence(f.file, 'JNP-CANCEL-01', 'epoch1');
  const p = f.fence.issue(identity(), 'epoch1', 1000), entry = f.fence.enterTransaction(p);
  assert.throws(() => second.transition('epoch1', 'epoch2'));
  f.set(9000); f.fence.uncertain(entry);
  assert.throws(() => second.transition('epoch1', 'epoch2')); // Expiry does not settle.
  f.fence.settleTransaction(entry, proof); second.transition('epoch1', 'epoch2');
  assert.throws(() => second.transition('epoch2', 'epoch1')); // No epoch resurrection.
  second.close(); f.fence.close();
});
test('transition wins: previously issued permit cannot enter', () => {
  const f = fixture(), p = f.fence.issue(identity(), 'epoch1', 1000);
  f.fence.transition('epoch1', 'epoch2');
  assert.throws(() => f.fence.enterTransaction(p)); f.fence.close();
});
test('multiple operations, duplicate ownership, stale settlement and idempotent proof', () => {
  const f = fixture();
  const a = f.fence.enterTransaction(f.fence.issue(identity('a'), 'epoch1', 1000));
  const b = f.fence.enterTransaction(f.fence.issue(identity('b'), 'epoch1', 1000));
  assert.throws(() => f.fence.enterTransaction(f.fence.issue(identity('capacity-overflow'), 'epoch1', 1000)));
  assert.throws(() => f.fence.enterTransaction(f.fence.issue(identity('a', 'new', 2), 'epoch1', 1000)));
  assert.throws(() => f.fence.settleTransaction({ ...a, ownerFence: 2 }, proof));
  f.fence.settleTransaction(a, proof); f.fence.settleTransaction(a, proof);
  assert.throws(() => f.fence.settleTransaction(a, { ...proof, kind: 'COMMIT_CONFIRMED' }));
  assert.throws(() => f.fence.transition('epoch1', 'epoch2'));
  assert.equal(f.fence.unresolved().length, 1);
  f.fence.settleTransaction(b, proof); f.fence.transition('epoch1', 'epoch2'); f.fence.close();
});
test('restart keeps uncertain entries; old capabilities fail; reconciliation checks exact ownership', async () => {
  const f = fixture();
  const permit = f.fence.issue(identity(), 'epoch1', 1000), a = f.fence.enterTransaction(permit);
  f.fence.uncertain(a); f.fence.close();
  const restart = new ExperimentFence(f.file, 'JNP-CANCEL-01', 'epoch1');
  assert.throws(() => restart.remainingMs(permit));
  assert.throws(() => restart.settleTransaction(a, proof));
  assert.throws(() => restart.transition('epoch1', 'epoch2'));
  await assert.rejects(restart.reconcile({ ...a, invocationId: 'stale' }, async () => proof));
  await assert.rejects(restart.reconcile(a, async () => { throw Error('Authority unavailable'); }));
  assert.equal(restart.unresolved().length, 1);
  await restart.reconcile(a, async row => { assert.equal(row.operationId, 'original'); return proof; });
  restart.transition('epoch1', 'epoch2'); restart.close();
});
test('permit equality, invalid lifetime, copied capability and backwards clock deny', () => {
  const f = fixture();
  assert.throws(() => f.fence.issue(identity(), 'epoch1', 1001));
  const p = f.fence.issue(identity(), 'epoch1', 1000);
  assert.throws(() => f.fence.remainingMs({ ...p }));
  f.set(1000); assert.throws(() => f.fence.enterTransaction(p));
  f.set(999); assert.throws(() => f.fence.remainingMs(p)); f.fence.close();
});

type Fake = { queries: string[]; client: Pick<PoolClient, 'query' | 'release'> };
function fake(onQuery: (sql: string) => void = () => {}): Fake {
  const queries: string[] = [];
  const client = { async query(sql: string) { queries.push(sql); onQuery(sql); return { command: sql.split(' ')[0], rows: [], rowCount: 0, fields: [], oid: 0 }; }, release() {} };
  return { queries, client: client as unknown as Fake['client'] };
}
function options(f: ReturnType<typeof fixture>, db: Fake, margin = 100) {
  return { fence: f.fence, permit: f.fence.issue(identity(), 'epoch1', 1000), settlementMarginMs: margin,
    phase: { remainingMs: () => 6500 }, acquire: async () => db.client, now: f.now };
}
test('confirmed rollback releases fence after post-lock expiry', async () => {
  const f = fixture(), db = fake(sql => { if (sql === 'SELECT locked') f.set(1000); });
  await assert.rejects(protectedTransaction({ ...options(f, db), run: async h => { await h.query('SELECT locked'); h.afterRowLock(); } }), Unconfirmed);
  assert.equal(db.queries.at(-1), 'ROLLBACK'); assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('expiry before mutation prevents write and confirms rollback', async () => {
  const f = fixture(), db = fake();
  await assert.rejects(protectedTransaction({ ...options(f, db), run: async h => { f.set(900); h.beforeFinalMutation(); await h.query('UPDATE fixture SET value=1'); } }));
  assert.ok(!db.queries.some(q => q.startsWith('UPDATE'))); assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('expiry before COMMIT prevents submission', async () => {
  const f = fixture(), db = fake();
  await assert.rejects(protectedTransaction({ ...options(f, db), run: async () => { f.set(1000); } }));
  assert.ok(!db.queries.includes('COMMIT')); assert.equal(db.queries.at(-1), 'ROLLBACK'); f.fence.close();
});
test('failed rollback remains fenced after elapsed observation and reconstruction', async () => {
  const f = fixture(), db = fake(sql => { if (sql === 'ROLLBACK') throw Error('lost rollback'); });
  await assert.rejects(protectedTransaction({ ...options(f, db), run: async () => { throw Error('failure'); } }));
  f.set(15000); assert.equal(f.fence.unresolved()[0].state, 'UNCERTAIN');
  assert.throws(() => f.fence.transition('epoch1', 'epoch2')); f.fence.close();
});
test('lost COMMIT acknowledgement never calls rollback or creates a new identity', async () => {
  const f = fixture(), db = fake(sql => { if (sql === 'COMMIT') throw Error('lost acknowledgement'); });
  let entry: Entry | undefined;
  await assert.rejects(protectedTransaction({ ...options(f, db), run: async () => 'done' }), (error: unknown) => {
    assert.ok(error instanceof Unconfirmed); entry = error.entry; return true;
  });
  assert.equal(entry!.operationId, 'original'); assert.equal(db.queries.includes('ROLLBACK'), false);
  assert.equal(f.fence.unresolved().length, 1); f.fence.close();
});
test('commit can cross precommit check expiry: known commit stays committed but success withheld', async () => {
  const f = fixture(), db = fake(sql => { if (sql === 'COMMIT') f.set(1001); });
  await assert.rejects(protectedTransaction({ ...options(f, db), run: async () => 'done' }), Unconfirmed);
  assert.equal(f.fence.unresolved().length, 0); // Confirmed COMMIT, never called rollback.
  assert.equal(db.queries.includes('ROLLBACK'), false); f.fence.close();
});
test('zero permit-minus-margin and phase equality deny before acquisition', async () => {
  const f = fixture(), db = fake(); let acquired = false;
  const o = options(f, db, 999); f.set(1);
  await assert.rejects(protectedTransaction({ ...o, acquire: async () => { acquired = true; return db.client; }, run: async () => {} }));
  assert.equal(acquired, false); assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
