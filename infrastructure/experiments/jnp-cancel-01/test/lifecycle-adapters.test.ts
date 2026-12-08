import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ExperimentFence } from '../src/fence.ts';
import { SYNTHETIC_AUDIENCE_POLICY } from './support/registrations.ts';
// @ts-expect-error Server-only JS bridge resolves dependency contracts at execution.
import { createLifecycleAdapters } from '../src/lifecycle-adapters.mjs';
const original = { jobId: 'job1', fence: 1, binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:bff-service',
  application: 'MARKETPLACE', contextBinding: 'context1', operationId: 'operation1', bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
  admission: { namespaceId: '00000000-0000-4000-8000-000000000001', epoch: '00000000-0000-4000-8000-000000000002', attemptComponent: '00000000-0000-4000-8000-000000000003' } } };
const grant = { workerIssuer: 'urn:test:worker', workerSubject: 'worker1', serviceAudience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
  grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1, action: 'CANCEL_LOGIN', issuedAtMs: 1000, expiresAtMs: 61000 };
function fixture() {
  const file = join(mkdtempSync(join(tmpdir(), 'jnp-lifecycle-')), 'authority.sqlite');
  let time = 0;
  const fence = new ExperimentFence(file, 'JNP-CANCEL-01', 'epoch1', () => time, true);
  const proofCapability = Object.freeze({ testOperator: true });
  const configuration = { fence, epoch: 'epoch1', settlementMarginMs: 100, original, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY,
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
test('stable binding ignores worker lease generations and job evidence but preserves immutable resource identity', () => {
  const f = fixture();
  const renewed = createLifecycleAdapters({ ...f.configuration, original: { ...original, jobId: 'worker-job2', fence: 7 } });
  assert.equal(renewed.businessKey, f.owner.businessKey);
  const other = createLifecycleAdapters({ ...f.configuration, original: { ...original,
    binding: { ...original.binding, contextBinding: 'another-resource' } } });
  assert.notEqual(other.businessKey, f.owner.businessKey);
  const otherOperation = createLifecycleAdapters({ ...f.configuration, original: { ...original,
    binding: { ...original.binding, operationFence: 1 } } });
  assert.notEqual(otherOperation.businessKey, f.owner.businessKey); // Original immutable field, not Claim.fence.
  f.fence.close();
});
test('new worker cannot take over an active or uncertain earlier stage or rebind historical reconciliation', async () => {
  const f = fixture(), first = f.owner.bffPort.enterTransaction(bffContext());
  const ticket = f.fence.unresolved()[0], historical = f.fence.entryContext(ticket);
  const nextOriginal = { ...original, fence: 2 };
  const next = createLifecycleAdapters({ ...f.configuration, original: nextOriginal });
  const context = { operation: 'complete', binding: nextOriginal.binding, claim: nextOriginal };
  assert.throws(() => next.bffPort.enterTransaction(context));
  first.beforeCommit(); first.uncertain(); assert.throws(() => next.bffPort.enterTransaction(context));
  await assert.rejects(next.reconcileRetained(ticket, f.proofCapability));
  await assert.rejects(f.owner.reconcileRetained({ ...ticket, ownerFence: 2 }, f.proofCapability));
  const wrongScope = createLifecycleAdapters({ ...f.configuration, original: { ...original,
    binding: { ...original.binding, contextBinding: 'wrong-context' } } });
  await assert.rejects(wrongScope.reconcileRetained(ticket, f.proofCapability));
  assert.deepEqual(f.fence.entryContext(ticket), historical); assert.equal(ticket.ownerFence, 1);
  await f.owner.reconcileRetained(ticket, f.proofCapability); // Explicit fresh operator authorizes exact OLD ownership.
  const progress = next.bffPort.enterTransaction(context);
  assert.equal(f.fence.unresolved()[0].ownerFence, 2);
  assert.deepEqual(f.fence.entryContext(ticket), historical); // Never overwritten by the new owner.
  assert.throws(() => first.settleTransaction('ROLLBACK_CONFIRMED'));
  progress.settleTransaction('NOT_STARTED'); f.fence.close();
});
test('independently registered distinct BFF and worker audiences admit the Auth entry', () => {
  const f = fixture(), c = authContext(f.owner);
  assert.notEqual(c.grant.serviceAudience, original.binding.serviceAudience);
  const ticket = f.owner.authPort.enterTransaction(c);
  f.owner.authPort.settleTransaction(c, ticket, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'distinct-audiences:rollback' });
  f.fence.close();
});
test('worker audience must be explicitly configured, registered, well formed and independently bound', () => {
  const f = fixture(), c = authContext(f.owner);
  for (const serviceAudience of [undefined, '', ' wrong ', 'bad\nvalue', 'MARKETPLACE', 'urn:test:unknown', original.binding.serviceAudience]) {
    assert.throws(() => f.owner.authPort.enterTransaction({ ...c, grant: { ...grant, serviceAudience } }));
  }
  for (const recoveryWorker of [undefined, { ...SYNTHETIC_AUDIENCE_POLICY.recoveryWorker, expectedAudience: '' },
    { ...SYNTHETIC_AUDIENCE_POLICY.recoveryWorker, expectedAudience: 'urn:test:unregistered' },
    { ...SYNTHETIC_AUDIENCE_POLICY.recoveryWorker, registrations: [] }]) {
    assert.throws(() => createLifecycleAdapters({ ...f.configuration, audiencePolicy: { ...SYNTHETIC_AUDIENCE_POLICY, recoveryWorker } }));
  }
  assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('BFF audience must match independent registered original caller and cannot default from its claim', () => {
  const f = fixture();
  assert.throws(() => createLifecycleAdapters({ ...f.configuration, audiencePolicy: undefined }));
  for (const serviceAudience of [undefined, '', ' wrong ', 'bad\nvalue', 'ADMIN', 'urn:test:unknown', grant.serviceAudience]) {
    assert.throws(() => createLifecycleAdapters({ ...f.configuration, original: { ...original, binding: { ...original.binding, serviceAudience } } }));
  }
  for (const bff of [undefined, { ...SYNTHETIC_AUDIENCE_POLICY.bff, expectedAudience: '' },
    { ...SYNTHETIC_AUDIENCE_POLICY.bff, registrations: [] },
    { ...SYNTHETIC_AUDIENCE_POLICY.bff, registrations: [{ callerIssuer: 'urn:other', serviceAudience: original.binding.serviceAudience }] }]) {
    assert.throws(() => createLifecycleAdapters({ ...f.configuration, audiencePolicy: { ...SYNTHETIC_AUDIENCE_POLICY, bff } }));
  }
  f.fence.close();
});
test('audience separation preserves action, registered worker identity, grant version and exact resource checks', () => {
  const f = fixture(), c = authContext(f.owner);
  for (const changed of [{ action: 'RELEASE_PAYMENT' }, { workerIssuer: 'urn:unregistered' }, { workerSubject: 'unknown' },
    { grantIssuer: 'urn:unregistered' }, { grantVersion: 0 }, { grantId: 'not-uuid' }]) {
    assert.throws(() => f.owner.authPort.enterTransaction({ ...c, grant: { ...grant, ...changed } }));
  }
  assert.throws(() => f.owner.authPort.enterTransaction({ ...c, binding: { ...c.binding, attemptComponent: '00000000-0000-4000-8000-000000000099' } }));
  assert.throws(() => f.owner.authPort.enterTransaction({ ...c, binding: { ...c.binding, callerIssuer: 'urn:other' } }));
  f.fence.close();
});
test('per-ticket getter queries phase, permit-minus-margin and original horizon without renewing entry', () => {
  const f = fixture(); let phase = 100;
  const owner = createLifecycleAdapters({ ...f.configuration, phase: { remainingMs: () => phase } });
  const c = authContext(owner);
  assert.throws(() => owner.authRemainingMs(c));
  const ticket = owner.authPort.enterTransaction(c), entry = f.fence.unresolved()[0];
  assert.equal(owner.authRemainingMs(c), 100);
  phase = 6500; f.set(10); assert.equal(owner.authRemainingMs(c), 90); // Initial horizon cannot restart.
  phase = 20; assert.equal(owner.authRemainingMs(c), 20); // Smaller current phase wins.
  assert.equal(f.fence.unresolved()[0].permitId, entry.permitId); assert.equal(f.fence.unresolved().length, 1);
  owner.authPort.settleTransaction(c, ticket, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'getter:rollback' });
  assert.throws(() => owner.authRemainingMs(c)); f.fence.close();
});
test('per-ticket getter retains exact ownership and denies permit-minus-margin equality', () => {
  const f = fixture(), c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
  assert.equal(f.owner.authRemainingMs(c), 900);
  f.set(850); assert.equal(f.owner.authRemainingMs(c), 50);
  assert.throws(() => f.owner.authRemainingMs({ ...c, ownerFence: 2 }));
  f.set(900); assert.throws(() => f.owner.authRemainingMs(c));
  f.owner.authPort.settleTransaction(c, ticket, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'margin:rollback' }); f.fence.close();
});
test('per-ticket getter remains current after confirmed COMMIT for independent disclosure', () => {
  const f = fixture(), c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
  f.owner.authPort.validate(c, ticket, 'BEFORE_COMMIT');
  f.owner.authPort.settleTransaction(c, ticket, { kind: 'COMMIT_CONFIRMED', evidenceId: 'getter:commit' });
  assert.equal(f.owner.authRemainingMs(c), 900); f.owner.afterAuthCommit(c);
  f.set(1000); assert.throws(() => f.owner.authRemainingMs(c)); assert.throws(() => f.owner.afterAuthCommit(c));
  assert.equal(f.fence.unresolved().length, 0); f.fence.close();
});
test('unknown COMMIT outcome cannot use getter as authority or release its fence', () => {
  const f = fixture(), c = authContext(f.owner), ticket = f.owner.authPort.enterTransaction(c);
  f.owner.authPort.validate(c, ticket, 'BEFORE_COMMIT'); f.owner.authPort.uncertain(c, ticket);
  assert.throws(() => f.owner.authRemainingMs(c)); assert.equal(f.fence.unresolved().length, 1);
  assert.throws(() => f.fence.transition('epoch1', 'epoch2')); f.fence.close();
});
