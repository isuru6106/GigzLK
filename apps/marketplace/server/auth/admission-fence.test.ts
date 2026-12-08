import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AdmissionCancellation, Claim } from './ports.ts';
import { admissionSecret, verificationSecret, binding, prepared, preBinding, request, credentials, harness, deferred } from './test-model.ts';

async function pendingAdmission() {
  const h = harness();
  h.model.prepareUncertain = true;
  await h.api.login(request(), credentials);
  h.model.fenceLocally(); // Synthetic only: no real durable BFF writer/proof.
  const claim: Claim = { binding: prepared, jobId: 'synthetic-admission-recovery', fence: 1 };
  return { ...h, claim };
}

test('confirmed admission fence resolves only exact locally disabled original recovery work', async () => {
  const h = await pendingAdmission();
  const before = { ...h.calls };
  assert.equal(await h.api.reconcile(h.claim), true);
  assert.equal(h.calls.cancelAdmission, 1); assert.equal(h.calls.cancel, 0);
  assert.equal(h.model.record?.reconciliation, false);
  assert.equal(h.model.recordState(), 'DISABLED'); assert.equal(h.model.selection, null);
  assert.equal(h.calls.login, before.login); assert.equal(h.calls.consume, before.consume);
  assert.equal(h.calls.component, before.component); assert.equal(h.calls.namespace, before.namespace);
});

test('Auth admission fence cannot substitute for confirmed durable BFF disabling', async () => {
  const h = harness(); h.model.prepareUncertain = true;
  await h.api.login(request(), credentials);
  const claim: Claim = { binding: prepared, jobId: 'synthetic-job', fence: 1 };
  assert.equal(await h.api.reconcile(claim), false);
  assert.equal(h.calls.cancelAdmission, 0); assert.equal(h.model.record?.reconciliation, true);
  h.deps.store.isDisabledForRecovery = async () => { throw Error('Local fencing acknowledgement unavailable'); };
  assert.equal(await h.api.reconcile(claim), false);
  assert.equal(h.calls.cancelAdmission, 0);
});

test('each wrong/missing echoed scope field or wrong confirmation status stays pending', async () => {
  for (const field of ['callerIssuer', 'audience', 'contextBinding', 'namespaceId', 'epoch', 'attemptComponent', 'status']) {
    for (const missing of [false, true]) {
      const h = await pendingAdmission();
      const cancel = h.deps.auth.cancelAdmission;
      h.deps.auth.cancelAdmission = async b => {
        const value = { ...await cancel(b) } as Record<string, unknown>;
        if (missing) delete value[field]; else value[field] = field === 'status' ? 'AUTH_ATTEMPT_CANCELLED' : 'other';
        return value as AdmissionCancellation;
      };
      assert.equal(await h.api.reconcile(h.claim), false);
      assert.equal(h.model.record?.reconciliation, true); assert.equal(h.model.recordState(), 'DISABLED');
    }
  }
});

test('unknown response fields, credentials or partial legacy CANCELLED result are not confirmation', async () => {
  for (const extra of [{ authorization: admissionSecret }, { verificationClaim: verificationSecret }, { attemptId: 'invented' }]) {
    const h = await pendingAdmission(); const cancel = h.deps.auth.cancelAdmission;
    h.deps.auth.cancelAdmission = async b => ({ ...await cancel(b), ...extra });
    assert.equal(await h.api.reconcile(h.claim), false);
    assert.equal(h.model.record?.reconciliation, true);
  }
  const h = await pendingAdmission();
  h.deps.auth.cancelAdmission = async () => ({ status: 'CANCELLED' } as unknown as AdmissionCancellation);
  assert.equal(await h.api.reconcile(h.claim), false);
});

test('lost acknowledgement, unavailable authority, wrong binding and exhausted capacity remain pending', async () => {
  for (const reason of ['lost acknowledgement after commit', 'AUTH_UNAVAILABLE', 'Forbidden', 'wrong binding', 'capacity exhausted']) {
    const h = await pendingAdmission();
    h.deps.auth.cancelAdmission = async () => { h.calls.cancelAdmission++; throw Error(reason); };
    assert.equal(await h.api.reconcile(h.claim), false);
    assert.equal(h.calls.cancelAdmission, 1); assert.equal(h.model.record?.reconciliation, true);
    assert.equal(h.model.recordState(), 'DISABLED'); assert.equal(h.calls.consume, 0);
  }
});

test('reconfirmation after lost response preserves one scope and never reconsumes admission', async () => {
  const h = await pendingAdmission(); const cancel = h.deps.auth.cancelAdmission;
  let lose = true;
  h.deps.auth.cancelAdmission = async b => {
    const result = await cancel(b);
    if (lose) { lose = false; throw Error('Lost confirmed transaction response'); }
    return result;
  };
  assert.equal(await h.api.reconcile(h.claim), false);
  assert.equal(await h.api.reconcile(h.claim), true); // explicit original-scope reconciliation invocation
  assert.equal(h.calls.cancelAdmission, 2); assert.equal(h.calls.component, 1);
  assert.equal(h.calls.consume, 0); assert.equal(h.calls.login, 0);
  assert.equal(await h.api.reconcile(h.claim), false); // completed work cannot be replayed
  assert.equal(h.calls.cancelAdmission, 2);
});

test('CANCEL_LOGIN authority is not CANCEL_ADMISSION authority; stale worker cannot dispatch', async () => {
  const h = await pendingAdmission();
  h.deps.authority.requireRecovery = async (_claim, action) => { if (action !== 'CANCEL_LOGIN') throw Error('Wrong action grant'); };
  assert.equal(await h.api.reconcile(h.claim), false); assert.equal(h.calls.cancelAdmission, 0);
  h.deps.authority.requireRecovery = async (_claim, action) => { assert.equal(action, 'CANCEL_ADMISSION'); };
  h.model.supersedeClaim();
  assert.equal(await h.api.reconcile(h.claim), false); assert.equal(h.calls.cancelAdmission, 0);
});

test('retained original Auth epoch is not replaced by current BFF epoch or a new namespace', async () => {
  const h = harness(); h.model.prepareUncertain = true;
  h.deps.auth.namespace = async () => ({ namespaceId: prepared.admission.namespaceId, epoch: '00000000-0000-4000-8000-000000000099' });
  await h.api.login(request(), credentials); h.model.fenceLocally();
  const original = h.model.record!.admission!;
  assert.notEqual(original.admission.epoch, preBinding.bffEpoch);
  assert.equal(await h.api.reconcile({ binding: original, jobId: 'synthetic-job', fence: 1 }), true);
});

test('missing namespace/component cannot manufacture a cancellation scope', async () => {
  const h = await pendingAdmission();
  assert.equal(await h.api.reconcile({ ...h.claim, binding: preBinding }), false);
  assert.equal(h.calls.cancelAdmission, 0); assert.equal(h.model.record?.reconciliation, true);
});

test('Auth confirmation followed by uncertain/stale local completion cannot resolve work or reactivate', async () => {
  for (const stale of [false, true]) {
    const h = await pendingAdmission();
    if (stale) {
      const entered = deferred<void>(), release = deferred<void>(); const cancel = h.deps.auth.cancelAdmission;
      h.deps.auth.cancelAdmission = async b => { entered.resolve(); await release.promise; return cancel(b); };
      const recovery = h.api.reconcile(h.claim); await entered.promise;
      h.model.supersedeClaim(); release.resolve(); assert.equal(await recovery, false);
    } else {
      h.model.completionUncertain = true; assert.equal(await h.api.reconcile(h.claim), false);
    }
    assert.equal(h.model.record?.reconciliation, true); assert.equal(h.model.recordState(), 'DISABLED');
    assert.equal(h.model.selection, null);
  }
});

test('known attempt keeps its separate exact-attempt cancellation semantics', async () => {
  const h = harness(); h.model.seed();
  await h.api.logout(new Request('https://marketplace.example.test', { method: 'POST' }));
  assert.equal(h.calls.cancel, 1); assert.equal(h.calls.cancelAdmission, 0);
  assert.equal(h.model.record?.association?.admission.attemptId, binding.admission.attemptId);
});
