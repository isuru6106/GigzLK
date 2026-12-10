import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SystemClock, ExecutionWindow } from '../src/domain/clock.ts';
import { assertDomainReady, domainAttachmentReady, ReconciliationWorker } from '../src/domain/reconciliation.ts';
import { PostgresFenceStore } from '../src/domain/postgres-fence.ts';
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
// @ts-expect-error Isolated JS transport factory; no app runtime import.
import { createDomainRuntime } from '../src/domain/transport.mjs';
test('real clock has a distinct boot identity and reads real monotonic/wall time', () => {
  const clock = new SystemClock(), other = new SystemClock(); const before = clock.monotonicMs();
  assert.ok(clock.wallMs() > 0); assert.ok(clock.monotonicMs() >= before); assert.notEqual(clock.bootId, other.bootId);
});
test('phase, permit-minus-margin and original horizon share a single clock envelope', () => {
  let time = 0, wall = 10000, phase = 100;
  const clock = { bootId: 'boot1', monotonicMs: () => time, wallMs: () => wall };
  const permit = { bootId: clock.bootId, monotonicDeadline: 1000, wallDeadline: 11000 };
  const window = new ExecutionWindow(clock, { remainingMs: () => phase }, permit, 100);
  assert.equal(window.remainingMs(), 100); time = 20; wall += 20; phase = 6500; assert.equal(window.remainingMs(), 80);
  time = 100; wall += 80; assert.throws(() => window.remainingMs());
});
test('restart, rollback clocks, malformed phase and expired equality deny rather than renew', () => {
  let time = 0, wall = 10000; const clock = { bootId: 'boot', monotonicMs: () => time, wallMs: () => wall };
  const permit = { bootId: 'boot', monotonicDeadline: 1000, wallDeadline: 11000 };
  assert.throws(() => new ExecutionWindow(clock, { remainingMs: () => NaN }, permit, 100));
  assert.throws(() => new ExecutionWindow(clock, { remainingMs: () => 6500 }, { ...permit, bootId: 'old-boot' }, 100));
  const window = new ExecutionWindow(clock, { remainingMs: () => 6500 }, permit, 100);
  time = 900; wall = 10900; assert.throws(() => window.remainingMs());
  wall = 10001; assert.throws(() => window.remainingMs());
});
test('domain gate cannot be enabled by caller boolean and default authority denies before connecting', async () => {
  assert.equal(domainAttachmentReady, false); assert.throws(assertDomainReady); assert.throws(() => createDomainRuntime({ domainAttachmentReady: true }));
  let connected = false;
  const pool = { connect: async () => { connected = true; throw Error('must not connect'); } } as unknown as Pool;
  const store = new PostgresFenceStore(pool, { environment: 'test', incarnation: randomUUID(), epoch: randomUUID(), revision: '1' },
    { lockMs: 250, statementMs: 1000, expectedRole: 'writer', expectedDatabase: 'fence' });
  await assert.rejects(store.read(randomUUID())); assert.equal(connected, false);
  assert.throws(() => new PostgresFenceStore(pool,{environment:'test',incarnation:randomUUID(),epoch:randomUUID(),revision:'1'},
    {lockMs:250,statementMs:1000,expectedRole:'writer',expectedDatabase:'fence'},
    {async assertCurrent(){},assertSettlement(){},assertRestore(){}}));
  const worker = new ReconciliationWorker(store, { workerId: 'test-worker', leaseMs: 1000, retryMs: 1000, maxAttempts: 2, batchSize: 1 });
  assert.throws(() => worker.start());
});
