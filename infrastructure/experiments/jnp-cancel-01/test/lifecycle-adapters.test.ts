import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ExperimentFence } from '../src/fence.ts';
// @ts-expect-error Server-only JS bridge resolves dependency contracts at execution.
import { createLifecycleAdapters } from '../src/lifecycle-adapters.mjs';
const original = { jobId: 'job1', fence: 1, binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:recovery',
  application: 'MARKETPLACE', contextBinding: 'context1', operationId: 'operation1', bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
  admission: { namespaceId: '00000000-0000-4000-8000-000000000001', epoch: '00000000-0000-4000-8000-000000000002', attemptComponent: '00000000-0000-4000-8000-000000000003' } } };
const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
  grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), 'jnp-lifecycle-')), 'authority.sqlite');
  let time = 0;
  const fence = new ExperimentFence(file, 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const proofCapability = Object.freeze({ testOperator: true });
  const configuration = { fence, epoch: 'epoch1', settlementMarginMs: 100, original,
    phase: { remainingMs: () => 6500 - time }, now: () => time,
    assertCurrentAuthority() {}, assertDisclosureAuthority() {},
    async reconcileAuthority(_association: unknown, _entry: unknown, proof: unknown) {
      assert.equal(proof, proofCapability); return { kind: 'COMMIT_CONFIRMED', evidenceId: 'operator:confirmed' };
    } };
  return { file, fence, configuration, owner: createLifecycleAdapters(configuration), proofCapability, set: (value: number) => { time = value; } };
}
function authContext(owner: ReturnType<typeof createLifecycleAdapters>) {
  return Object.freeze({ binding: owner.authReference, grant, invocationId: 'auth-invoke1', ownerFence: original.fence,
    operationId: createHash('sha256').update('gigzlk.auth.cancel.lifecycle.v1\0' + JSON.stringify(owner.authReference)).digest('hex') });
}
const bffContext = () => ({ operation: 'current', binding: original.binding,
  claim: { binding: original.binding, jobId: original.jobId, fence: original.fence } });
test('BFF repeated reads use distinct invocations with stable business mapping and exact settlement', () => {
  const f = fixture(), first = f.owner.bffPort.enterTransaction(bffContext());
  const a = f.fence.unresolved()[0];
  first.afterRowLock(); first.beforeCommit(); first.settleTransaction('COMMIT_CONFIRMED'); first.afterCommit();
  first.settleTransaction('COMMIT_CONFIRMED');
  const second = f.owner.bffPort.enterTransaction(bffContext()), b = f.fence.unresolved()[0];
  assert.equal(a.operationId, b.operationId); assert.notEqual(a.invocationId, b.invocationId);
  second.settleTransaction('NOT_STARTED');
  assert.equal(f.fence.entryContext(b)?.stage, 'current'); assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('ports deny absent authority, mismatched original binding, claim and Auth ticket ownership', () => {
  const f = fixture();
  assert.throws(() => createLifecycleAdapters({ ...f.configuration, assertCurrentAuthority: undefined }));
  const asynchronous = createLifecycleAdapters({ ...f.configuration, async assertCurrentAuthority() {} });
  assert.throws(() => asynchronous.bffPort.enterTransaction(bffContext()));
  const promised = createLifecycleAdapters({ ...f.configuration, assertCurrentAuthority() { return Promise.reject(Error('not local')); } });
  assert.throws(() => promised.bffPort.enterTransaction(bffContext()));
  assert.throws(() => f.owner.bffPort.enterTransaction({ ...bffContext(), binding: { ...original.binding, contextBinding: 'wrong' } }));
  assert.throws(() => f.owner.bffPort.enterTransaction({ ...bffContext(), claim: { ...original, fence: 2 } }));
  const c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
  assert.throws(() => f.owner.authPort.validate({ ...c, invocationId: 'other' }, ticket, 'AFTER_ROW_LOCK'));
  assert.throws(() => f.owner.authPort.validate(c, Object.freeze({}), 'AFTER_ROW_LOCK'));
  f.owner.authPort.settleTransaction(c, ticket, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'rollback:1' }); f.fence.close();
});
test('Auth original reference survives restart; fresh operator proof reconciles exact entry', async () => {
  const f = fixture(), c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
  f.owner.authPort.validate(c, ticket, 'BEFORE_COMMIT'); f.owner.authPort.uncertain(c, ticket);
  const entry = f.fence.unresolved()[0]; assert.equal(entry.operationId, 'auth:' + c.operationId); f.fence.close();
  const restart = new ExperimentFence(f.file, 'JNP-CANCEL-01', 'epoch1');
  const owner = createLifecycleAdapters({ ...f.configuration, fence: restart });
  assert.equal((restart.entryContext(entry)?.original as typeof original).binding.operationId, 'operation1');
  await assert.rejects(owner.reconcileRetained({ ...entry, invocationId: 'wrong' }, f.proofCapability));
  await assert.rejects(owner.reconcileRetained(entry, {}));
  assert.throws(() => restart.transition('epoch1', 'epoch2'));
  await owner.reconcileRetained(entry, f.proofCapability); assert.equal(restart.unresolved().length, 0);
  restart.transition('epoch1', 'epoch2'); restart.close();
});
test('submitted COMMIT cannot settle as rollback; uncertain capacity waits for reconciliation', async () => {
  const f = fixture(), c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
  f.owner.authPort.validate(c, ticket, 'BEFORE_COMMIT'); f.owner.authPort.uncertain(c, ticket);
  assert.throws(() => f.owner.authPort.settleTransaction(c, ticket, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'misleading:rollback' }));
  const another = f.fence.enterTransaction(f.fence.issue({ operationId: 'other', invocationId: 'other-invoke', ownerFence: 1 }, 'epoch1', 1000));
  assert.throws(() => f.fence.enterTransaction(f.fence.issue({ operationId: 'overflow', invocationId: 'overflow-invoke', ownerFence: 1 }, 'epoch1', 1000)));
  f.set(15000); assert.equal(f.fence.unresolved().length, 2);
  await f.owner.authPort.reconcileTransaction(c, ticket, f.proofCapability);
  f.fence.settleTransaction(another, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'other:rollback' }); f.fence.close();
});
test('all stage checks deny at permit-minus-margin equality', () => {
  for (const stage of ['AFTER_ROW_LOCK', 'BEFORE_FINAL_MUTATION', 'BEFORE_COMMIT']) {
    const f = fixture(), c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
    f.set(900); assert.throws(() => f.owner.authPort.validate(c, ticket, stage));
    f.owner.authPort.settleTransaction(c, ticket, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'expiry:rollback' });
    assert.equal(f.fence.unresolved().length, 0); f.fence.close();
  }
});
test('known late BFF COMMIT settles but disclosure fails and never becomes rollback', () => {
  const f = fixture(), hooks = f.owner.bffPort.enterTransaction(bffContext());
  hooks.beforeCommit(); f.set(1001); hooks.settleTransaction('COMMIT_CONFIRMED');
  assert.throws(() => hooks.afterCommit()); assert.throws(() => hooks.settleTransaction('ROLLBACK_CONFIRMED'));
  assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('disclosure requires independent current authority after timely known commit', () => {
  const f = fixture(), owner = createLifecycleAdapters({ ...f.configuration, assertDisclosureAuthority() { throw Error('revoked disclosure'); } });
  const c = authContext(owner), ticket = owner.authPort.enterTransaction(c);
  owner.authPort.validate(c, ticket, 'BEFORE_COMMIT');
  owner.authPort.settleTransaction(c, ticket, { kind: 'COMMIT_CONFIRMED', evidenceId: 'commit:1' });
  assert.throws(() => owner.afterAuthCommit(c)); assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('admission denies invalid phase and later phases cannot extend initial budget', () => {
  const f = fixture();
  for (const value of [0, NaN]) {
    const owner = createLifecycleAdapters({ ...f.configuration, phase: { remainingMs: () => value } });
    assert.throws(() => owner.bffPort.enterTransaction(bffContext()));
  }
  let remaining = 100;
  const owner = createLifecycleAdapters({ ...f.configuration, phase: { remainingMs: () => remaining } });
  const hooks = owner.bffPort.enterTransaction(bffContext()); remaining = 6500; f.set(100);
  assert.throws(() => hooks.afterRowLock()); hooks.settleTransaction('ROLLBACK_CONFIRMED'); f.fence.close();
});
