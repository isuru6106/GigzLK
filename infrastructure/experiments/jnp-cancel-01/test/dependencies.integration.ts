import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// JS bridge deliberately resolves dependency modules at execution, not normal runtime.
// @ts-expect-error The additive bridge consumes dependency exports only in the combined worktree.
import { loadMemberHooks, createExperimentInvocation, inventoryWithMember1 } from '../src/composition.mjs';
import { ExperimentFence } from '../src/fence.ts';
const hooks = await loadMemberHooks();
const claim = { jobId: 'job1', fence: 1, binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:recovery',
  application: 'MARKETPLACE', contextBinding: 'context1', operationId: 'operation1', bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
  admission: { namespaceId: '00000000-0000-4000-8000-000000000001', epoch: '00000000-0000-4000-8000-000000000002', attemptComponent: '00000000-0000-4000-8000-000000000003' } } };
test('combined dependency profile, receiver markers and fixture hooks retain original identity', async () => {
  let time = 0;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-combined-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true,
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, claim, now: () => time }, hooks);
  assert.equal(invocation.domainAttachmentReady, false);
  await invocation.coordinator.preflight(async (budget: { remainingMs(): number }) => { assert.equal(budget.remainingMs(), 500); time = 10; });
  await invocation.coordinator.exchange(async (receiver: { requestBodyReceived(): unknown; applicationStarted(): { remainingMs(): number }; applicationFinished(): unknown }) => {
    time = 20; receiver.requestBodyReceived(); const budget = receiver.applicationStarted();
    const authReceiver = new hooks.RecoveryDeadline(6500, () => time);
    assert.equal(budget.remainingMs(), 6500); assert.equal(authReceiver.remainingMs(), 6500);
    time = 30; assert.equal(authReceiver.remainingMs(), 6490); receiver.applicationFinished();
  });
  await invocation.coordinator.complete(async () => { time = 40; });
  assert.equal(invocation.original.binding.operationId, 'operation1'); assert.equal(invocation.settlementStatus().settled, true);
  time = 15000; assert.equal(invocation.settlementStatus().observationRemainingMs, 0); fence.close();
});
test('observation expiry and local promise settlement cannot release an unresolved fixture fence', async () => {
  let time = 0;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-combined-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true,
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, claim, now: () => time }, hooks);
  await assert.rejects(invocation.fixtureTransaction('auth-cancel', { remainingMs: () => 6500 }, async () => ({
    async query(sql: string) { if (sql === 'COMMIT') throw Error('lost ack'); return { command: sql, rows: [] }; }, release() {},
  }), async () => {}));
  invocation.coordinator.failClosed(); time = 15000;
  const status = invocation.settlementStatus(); assert.equal(status.observationRemainingMs, 0); assert.equal(status.settled, false);
  assert.equal(invocation.coordinator.pendingOperations(), 0); assert.throws(() => fence.transition('epoch1', 'epoch2')); fence.close();
});
test('dependency inventory helper aggregates every supplied pool without reading secrets', () => {
  const inventory = inventoryWithMember1(hooks, [
    { id: 'runtime', replica: 'auth1', kind: 'AUTH', pool: { options: { max: 5 }, totalCount: 1, idleCount: 0, waitingCount: 0 } },
    { id: 'runtime', replica: 'auth2', kind: 'AUTH', pool: { options: { max: 5 }, totalCount: 1, idleCount: 0, waitingCount: 0 } },
  ]);
  assert.equal(inventory.configuredConnections, 10); assert.equal(inventory.observedConnections, 2);
});
test('experiment bridge rejects activation and normal providers stay disconnected/default denying', () => {
  assert.throws(() => createExperimentInvocation({ activation: true }, hooks));
  const runtime = readFileSync(new URL('../../../../apps/marketplace/server/auth/runtime.ts', import.meta.url), 'utf8');
  const restore = readFileSync(new URL('../../../../services/auth/src/recovery-runtime/recovery-store.ts', import.meta.url), 'utf8');
  assert.match(runtime, /createAuthHandlers\(deniedDependencies/); assert.doesNotMatch(runtime, /jnp|experiments/i);
  assert.match(restore, /class RecoveryRestoreAuthority[\s\S]*?throw admissionUnavailable\(\)/);
});
test('actual Auth lifecycle export binds entry, validation, known settlement and separate disclosure', () => {
  let time = 0;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-auth-hooks-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true,
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, claim, now: () => time }, hooks);
  const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
  const bound = invocation.bindAuthLifecycle(grant, { remainingMs: () => 6500 }, {
    assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('not required'); },
  });
  bound.lifecycle.enterTransaction();
  const entry = fence.unresolved()[0], association = fence.entryContext(entry);
  assert.equal(association!.authOperationId, bound.lifecycle.context.operationId);
  assert.notEqual(bound.lifecycle.context.operationId, claim.binding.operationId);
  bound.lifecycle.afterRowLock(); bound.lifecycle.beforeFinalMutation(); bound.lifecycle.beforeCommit();
  time = 1001; bound.lifecycle.settleTransaction({ kind: 'COMMIT_CONFIRMED', evidenceId: 'driver receipt ' + 'x'.repeat(200) });
  assert.throws(() => bound.afterCommit()); assert.equal(fence.unresolved().length, 0);
  assert.equal(bound.domainAttachmentReady, false); invocation.coordinator.failClosed(); fence.close();
});
test('actual Auth reconciliation retains original business key independently of fresh grant and invocation', async () => {
  let time = 0;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-auth-hooks-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true,
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, claim, now: () => time }, hooks);
  const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
  const proof = Object.freeze({ currentOperator: 'synthetic' });
  const authority = { assertCurrentAuthority() {}, assertDisclosureAuthority() {},
    async reconcileAuthority(association: { original: typeof claim }, _entry: unknown, received: unknown) {
      assert.equal(received, proof); assert.equal(association.original.binding.operationId, 'operation1');
      return { kind: 'COMMIT_CONFIRMED', evidenceId: 'operator:lookup-original' };
    } };
  const first = invocation.bindAuthLifecycle(grant, { remainingMs: () => 6500 }, authority);
  const fresh = invocation.bindAuthLifecycle({ ...grant, grantId: '00000000-0000-4000-8000-000000000005' }, { remainingMs: () => 6500 }, authority);
  assert.equal(first.lifecycle.context.operationId, fresh.lifecycle.context.operationId);
  assert.notEqual(first.lifecycle.context.invocationId, fresh.lifecycle.context.invocationId);
  first.lifecycle.enterTransaction(); first.lifecycle.beforeCommit(); first.lifecycle.uncertain();
  time = 15000; assert.equal(invocation.settlementStatus().settled, false);
  assert.throws(() => first.lifecycle.settleTransaction({ kind: 'ROLLBACK_CONFIRMED', evidenceId: 'not-proof' }));
  await first.lifecycle.reconcileTransaction(proof); assert.equal(invocation.settlementStatus().settled, true);
  assert.equal(invocation.domainAttachmentReady, false); invocation.coordinator.failClosed(); fence.close();
});
