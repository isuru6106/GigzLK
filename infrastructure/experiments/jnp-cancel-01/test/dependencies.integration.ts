import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// JS bridge deliberately resolves dependency modules at execution, not normal runtime.
// @ts-expect-error The additive bridge consumes dependency exports only in the combined worktree.
import { loadMemberHooks, createExperimentInvocation, inventoryWithMember1 } from '../src/composition.mjs';
import { ExperimentFence } from '../src/fence.ts';
import { SYNTHETIC_AUDIENCE_POLICY } from './support/registrations.ts';
const hooks = await loadMemberHooks();
const claim = { jobId: 'job1', fence: 1, binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:bff-service',
  application: 'MARKETPLACE', contextBinding: 'context1', operationId: 'operation1', bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
  admission: { namespaceId: '00000000-0000-4000-8000-000000000001', epoch: '00000000-0000-4000-8000-000000000002', attemptComponent: '00000000-0000-4000-8000-000000000003' } } };
test('combined dependency profile, receiver markers and fixture hooks retain original identity', async () => {
  let time = 0;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-combined-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true,
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => time }, hooks);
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
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => time }, hooks);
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
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => time }, hooks);
  const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
  const bound = invocation.bindAuthLifecycle(grant, { remainingMs: () => 6500 }, {
    assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('not required'); },
  });
  assert.notEqual(grant.serviceAudience, claim.binding.serviceAudience);
  bound.lifecycle.enterTransaction();
  const entry = fence.unresolved()[0], association = fence.entryContext(entry);
  assert.equal(association!.authOperationId, bound.lifecycle.context.operationId);
  assert.notEqual(bound.lifecycle.context.operationId, claim.binding.operationId);
  bound.lifecycle.afterRowLock(); bound.lifecycle.beforeFinalMutation(); bound.lifecycle.beforeCommit();
  time = 1001; bound.lifecycle.settleTransaction({ kind: 'COMMIT_CONFIRMED', evidenceId: 'driver receipt ' + 'x'.repeat(200) });
  assert.throws(() => bound.afterCommit()); assert.equal(fence.unresolved().length, 0);
  assert.equal(bound.domainAttachmentReady, false); invocation.coordinator.failClosed(); fence.close();
});
test('actual lifecycle contracts reject cross-stage lease takeover and preserve original historical ownership', async () => {
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-p2-dependency-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => 0, true);
  const proof = Object.freeze({ authorizedOriginalLookup: true });
  const authority = { assertCurrentAuthority() {}, assertDisclosureAuthority() {},
    async reconcileAuthority(association: { ownerFence: number }, _entry: unknown, received: unknown) {
      assert.equal(association.ownerFence, 1); assert.equal(received, proof); return { kind: 'COMMIT_CONFIRMED', evidenceId: 'original:lookup' };
    } };
  const config = { experiment: 'JNP-CANCEL-01', disposableVerification: true, activation: false,
    fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, now: () => 0 };
  const oldInvocation = createExperimentInvocation({ ...config, claim }, hooks);
  const renewedClaim = { ...claim, fence: 2 };
  const renewedInvocation = createExperimentInvocation({ ...config, claim: renewedClaim }, hooks);
  const old = oldInvocation.lifecycleAdapters({ remainingMs: () => 6500 }, authority);
  const renewed = renewedInvocation.lifecycleAdapters({ remainingMs: () => 6500 }, authority);
  assert.equal(old.businessKey, renewed.businessKey);
  const first = old.bffPort.enterTransaction({ operation: 'current', binding: claim.binding, claim });
  const entry = fence.unresolved()[0], historical = fence.entryContext(entry);
  const next = { operation: 'complete', binding: renewedClaim.binding, claim: renewedClaim };
  assert.throws(() => renewed.bffPort.enterTransaction(next));
  first.beforeCommit(); first.uncertain(); assert.throws(() => renewed.bffPort.enterTransaction(next));
  await assert.rejects(renewed.reconcileRetained(entry, proof));
  assert.deepEqual(fence.entryContext(entry), historical);
  await old.reconcileRetained(entry, proof); renewed.bffPort.enterTransaction(next).settleTransaction('NOT_STARTED');
  assert.deepEqual(fence.entryContext(entry), historical);
  oldInvocation.coordinator.failClosed(); renewedInvocation.coordinator.failClosed(); fence.close();
});
test('actual Auth binder and owner reject unregistered worker audiences and preserve grant/resource checks', () => {
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-p2-audience-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => 0, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true, activation: false,
    fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => 0 }, hooks);
  const authority = { assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('unavailable'); } };
  const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
  for (const changed of [{ serviceAudience: undefined }, { serviceAudience: '' }, { serviceAudience: ' bad ' },
    { serviceAudience: 'urn:unregistered' }, { serviceAudience: claim.binding.serviceAudience }, { action: 'RELEASE_PAYMENT' },
    { grantVersion: 0 }, { workerIssuer: 'urn:unregistered' }]) {
    assert.throws(() => invocation.bindAuthLifecycle({ ...grant, ...changed }, { remainingMs: () => 6500 }, authority).lifecycle.enterTransaction());
  }
  const owner = invocation.lifecycleAdapters({ remainingMs: () => 6500 }, authority);
  const wrongScope = hooks.bindRecoveryLifecycle({ binding: { ...owner.authReference, contextBinding: 'different-resource' },
    grant, invocationId: 'wrong-scope', ownerFence: 1 }, owner.authPort);
  assert.throws(() => wrongScope.enterTransaction()); assert.equal(fence.unresolved().length, 0);
  invocation.coordinator.failClosed(); fence.close();
});
test('actual BFF coordinator claim cannot supply its own audience registration expectations', () => {
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-p2-bff-audience-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => 0, true);
  const config = { experiment: 'JNP-CANCEL-01', disposableVerification: true, activation: false,
    fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, now: () => 0 };
  for (const serviceAudience of [undefined, '', ' bad ', 'urn:unregistered', 'urn:test:recovery']) {
    assert.throws(() => createExperimentInvocation({ ...config, claim: { ...claim, binding: { ...claim.binding, serviceAudience } } }, hooks));
  }
  assert.throws(() => createExperimentInvocation({ ...config, claim, audiencePolicy: undefined }, hooks));
  const unregistered = { ...SYNTHETIC_AUDIENCE_POLICY, bff: { expectedAudience: claim.binding.serviceAudience, registrations: [] } };
  assert.throws(() => createExperimentInvocation({ ...config, claim, audiencePolicy: unregistered }, hooks)); fence.close();
});
test('actual Auth reconciliation retains original business key independently of fresh grant and invocation', async () => {
  let time = 0;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-auth-hooks-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true,
    activation: false, fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => time }, hooks);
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
test('actual Auth SQL-driver factory consumes the lazy per-ticket getter and post-COMMIT binding', async () => {
  let time = 0, phase = 100;
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-driver-contract-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true, activation: false,
    fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => time }, hooks);
  const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
  const authority = { assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('unavailable'); } };
  const bound = invocation.bindAuthLifecycle(grant, { remainingMs: () => phase }, authority);
  const pool = new hooks.RecoveryDriverPool({ host: '127.0.0.1', port: 1, user: 'synthetic-unused', database: 'synthetic-unused', max: 1 });
  try {
    const driver = hooks.createRecoveryDriverExecutor({ pool, expectedRole: 'auth_runtime', expectedDatabase: 'synthetic-unused',
      config: { budgets: { transactionMs: 1500 } }, lifecycle: bound.lifecycle, receiverDeadline: new hooks.RecoveryDeadline(6500),
      executionBudget: bound.executionBudget, afterCommit: bound.afterCommit });
    assert.equal(driver.status().used, false); assert.throws(() => bound.executionBudget.remainingMs());
    bound.lifecycle.enterTransaction(); assert.equal(bound.executionBudget.remainingMs(), 100);
    phase = 6500; time = 10; assert.equal(bound.executionBudget.remainingMs(), 90);
    assert.throws(() => bound.afterCommit());
    bound.lifecycle.settleTransaction({ kind: 'ROLLBACK_CONFIRMED', evidenceId: 'synthetic-no-BEGIN:contract-test' });
    assert.equal(fence.unresolved().length, 0);
  } finally { await pool.end(); invocation.coordinator.failClosed(); fence.close(); }
});
test('composition attachment uses exact admitted scope and the Auth-exported pool contract', async () => {
  const fence = new ExperimentFence(join(mkdtempSync(join(tmpdir(), 'jnp-attachment-contract-')), 'fence.sqlite'), 'JNP-CANCEL-01', 'epoch1', () => 0, true);
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true, activation: false,
    fence, epoch: 'epoch1', settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => 0 }, hooks);
  const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
  const authority = { assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('unavailable'); } };
  const bound = invocation.bindAuthLifecycle(grant, { remainingMs: () => 6500 }, authority);
  const pool = new hooks.RecoveryDriverPool({ host: '127.0.0.1', port: 1, user: 'synthetic-unused', database: 'synthetic-unused', max: 1 });
  try {
    const bridge = invocation.authAttachment({ remainingMs: () => 6500 }, { pool, expectedRole: 'auth_runtime', expectedDatabase: 'synthetic-unused', config: { budgets: { transactionMs: 1500 } } }, authority);
    assert.throws(() => bridge.attachment.bind({ binding: { ...bound.lifecycle.context.binding, contextBinding: 'wrong' }, grant }, new hooks.RecoveryDeadline(6500)));
    const executor = bridge.attachment.bind({ binding: bound.lifecycle.context.binding, grant }, new hooks.RecoveryDeadline(6500));
    assert.equal(bridge.invocations().length, 1); assert.equal(executor.status().used, false);
    assert.equal(bridge.domainAttachmentReady, false); assert.equal(fence.unresolved().length, 0);
    assert.throws(() => hooks.createRecoveryDriverExecutor({ pool: {}, expectedRole: 'auth_runtime', expectedDatabase: 'synthetic-unused',
      config: {}, lifecycle: bound.lifecycle, receiverDeadline: new hooks.RecoveryDeadline(6500), executionBudget: bound.executionBudget, afterCommit: bound.afterCommit }));
  } finally { await pool.end(); invocation.coordinator.failClosed(); fence.close(); }
});
