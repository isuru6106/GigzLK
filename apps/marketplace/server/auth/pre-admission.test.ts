import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthHandlers } from './http.ts';
import type { Binding, Claim } from './ports.ts';
import { origin, preBinding, binding, prepared, credentials, admissionSecret, verificationSecret, request, deferred, harness } from './test-model.ts';

test('proposed sequence persists original operation, admission references and attempt before verification', async () => {
  const h = harness();
  assert.equal((await h.api.login(request(), credentials)).code, 'AUTH_DELIVERY_NOT_ENABLED');
  assert.deepEqual(h.events, ['bff-reserve', 'auth-namespace', 'persist-admission', 'auth-reserve', 'auth-consume', 'persist-attempt', 'verification-authority', 'verify-and-issue']);
  assert.equal(h.calls.component, 1);
  assert.deepEqual(h.model.record?.binding, preBinding);
  assert.deepEqual(h.model.record?.association?.admission, binding.admission);
  assert.notEqual(preBinding.bffEpoch, binding.admission.epoch);
});

test('no Auth action or component generation occurs after uncertain original reservation', async () => {
  const h = harness(); h.model.reserveUncertain = true;
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.calls.namespace, 0); assert.equal(h.calls.component, 0);
  assert.equal(h.calls.reserveAdmission, 0); assert.equal(h.calls.consume, 0);
  assert.equal(h.model.record?.reconciliation, true);
});

test('uncertain admission-reference persistence blocks Auth reservation and preserves the original component', async () => {
  const h = harness(); h.model.prepareUncertain = true;
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.deepEqual(h.model.record?.admission?.admission, prepared.admission);
  assert.equal(h.calls.reserveAdmission, 0); assert.equal(h.calls.consume, 0); assert.equal(h.calls.login, 0);
  h.model.prepareUncertain = false;
  assert.equal((await h.api.login(request(), credentials)).status, 409);
  assert.equal(h.calls.component, 1); assert.equal(h.calls.namespace, 1);
});

test('lost Auth admission reservation or consumption preserves references without retry or a new component', async () => {
  for (const phase of ['reserve', 'consume'] as const) {
    const h = harness();
    if (phase === 'reserve') h.deps.auth.reserveAdmission = async () => { h.calls.reserveAdmission++; throw Error('Lost Auth reservation response'); };
    else h.deps.auth.consumeAdmission = async () => { h.calls.consume++; throw Error('Lost after Auth consumption commit'); };
    assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
    assert.deepEqual(h.model.record?.admission?.admission, prepared.admission);
    assert.equal(h.model.record?.association, null); assert.equal(h.model.record?.reconciliation, true);
    assert.equal(h.calls.login, 0); assert.equal(h.calls.associate, 0);
    assert.equal((await h.api.login(request(), credentials)).status, 409);
    assert.equal(h.calls.reserveAdmission, 1); assert.equal(h.calls.component, 1);
    assert.equal(h.calls.consume, phase === 'consume' ? 1 : 0);
  }
});

test('uncertain returned-attempt association blocks verification and cannot be replaced', async () => {
  const h = harness(); h.model.associationUncertain = true;
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.model.record?.association?.admission.attemptId, binding.admission.attemptId);
  assert.equal(h.calls.login, 0); assert.equal(h.calls.verificationGrant, 0);
  assert.equal((await h.api.login(request(), credentials)).status, 409);
  assert.equal(h.calls.consume, 1); assert.equal(h.calls.component, 1);
});

test('EXISTING consumption persists metadata but never restarts verification or reconstructs a claim', async () => {
  const h = harness();
  h.deps.auth.consumeAdmission = async () => ({ status: 'EXISTING', binding });
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.calls.associate, 1); assert.equal(h.calls.login, 0); assert.equal(h.calls.verificationGrant, 0);
});

test('wrong namespace, Auth epoch, component or BFF operation in returned association is rejected', async () => {
  for (const change of [
    { admission: { ...binding.admission, namespaceId: 'other' } },
    { admission: { ...binding.admission, epoch: 'other' } },
    { admission: { ...binding.admission, attemptComponent: 'other' } },
    { operationId: 'other' }, { selectionGeneration: 4 }, { operationFence: 8 },
  ]) {
    const h = harness();
    h.deps.auth.consumeAdmission = async () => ({ status: 'ADMITTED', binding: { ...binding, ...change }, verificationClaim: verificationSecret });
    assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
    assert.equal(h.calls.associate, 0); assert.equal(h.calls.login, 0);
  }
});

test('persisted association and verification claim do not substitute for payload authorization', async () => {
  const h = harness();
  h.deps.authority.requireVerificationBinding = async () => { throw Error('Caller/context/payload proof denied'); };
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.calls.associate, 1); assert.equal(h.calls.login, 0);
  assert.equal(h.model.record?.reconciliation, true);
});

test('admission authorization and verification claim are transient, excluded from persisted metadata and responses', async () => {
  const h = harness();
  const consume = h.deps.auth.consumeAdmission, login = h.deps.auth.login;
  let seenAuthorization = '', seenClaim = '';
  h.deps.auth.consumeAdmission = async (b, authorization) => { seenAuthorization = authorization; return consume(b, authorization); };
  h.deps.auth.login = async (b, claim, payload) => { seenClaim = claim; return login(b, claim, payload); };
  const response = await createAuthHandlers(h.deps, origin).login(request());
  assert.equal(seenAuthorization, admissionSecret); assert.equal(seenClaim, verificationSecret);
  const text = JSON.stringify(h.model.record) + await response.text();
  for (const secret of [admissionSecret, verificationSecret, credentials.password, credentials.email]) assert.equal(text.includes(secret), false);
  assert.equal(response.headers.has('set-cookie'), false);
});

test('adapter mutation during association cannot change the captured attempt or verification secret', async () => {
  const h = harness();
  const mutable = { status: 'ADMITTED' as const, binding: { ...binding, admission: { ...binding.admission } }, verificationClaim: verificationSecret };
  h.deps.auth.consumeAdmission = async () => mutable;
  const associate = h.deps.store.associateAttempt;
  h.deps.store.associateAttempt = async b => {
    mutable.binding.admission.attemptId = 'other'; mutable.verificationClaim = 'changed';
    return associate(b);
  };
  await h.api.login(request(), credentials);
  assert.equal(h.calls.login, 1);
  assert.equal(h.model.record?.association?.admission.attemptId, binding.admission.attemptId);
});

test('unassociated recovery stays pending without invented status lookup, consumption or cancellation', async () => {
  for (const original of [preBinding, prepared]) {
    const h = harness(); h.model.prepareUncertain = true;
    await h.api.login(request(), credentials);
    const claim: Claim = { binding: original, jobId: 'synthetic-pending-job', fence: 1 };
    assert.equal(await h.api.reconcile(claim), false);
    assert.equal(h.calls.cancel, 0); assert.equal(h.calls.consume, 0);
    assert.equal(h.model.record?.reconciliation, true);
  }
});

test('historical disclosure and cancellation require separate action grants without user credentials', async () => {
  const h = harness(); h.model.seed();
  h.deps.authority.requireHistoricalDisclosure = async () => { throw Error('No READ_LOGIN_OUTCOME grant'); };
  await assert.rejects(() => h.api.history(new Request(origin)));
  const result = await h.api.logout(new Request(origin, { method: 'POST' }));
  assert.equal(result.code, 'LOGOUT_COMPLETE'); assert.equal(h.model.selection, null);
  h.model.denyRecovery = true;
  assert.equal(await h.api.reconcile({ binding, jobId: 'synthetic-job', fence: 1 }), false);
});

test('late association/activation after a synthetic operation fence cannot verify or install credentials', async () => {
  const h = harness();
  const entered = deferred<void>(), released = deferred<void>();
  const associate = h.deps.store.associateAttempt;
  h.deps.store.associateAttempt = async b => { entered.resolve(); await released.promise; return associate(b); };
  const result = h.api.login(request(), credentials); await entered.promise;
  // Simulates a durable operation fence, not real DB/browser authority.
  if (h.model.record) h.model.record.state = 'DISABLED';
  released.resolve();
  assert.equal((await result).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.calls.login, 0); assert.equal(h.calls.activate, 0);
});

test('unexpected secret fields on admitted metadata cannot enter association or recovery records', async () => {
  const h = harness();
  const unsafe = { ...binding, admission: { ...binding.admission, verificationClaim: verificationSecret, authorization: admissionSecret } } as Binding;
  h.deps.auth.consumeAdmission = async () => ({ status: 'ADMITTED', binding: unsafe, verificationClaim: verificationSecret });
  await h.api.login(request(), credentials);
  const stored = JSON.stringify(h.model.record);
  assert.equal(stored.includes(verificationSecret), false); assert.equal(stored.includes(admissionSecret), false);
});

test('unexpected admission/verification fields on issuance are stripped before credential custody', async () => {
  const h = harness();
  const login = h.deps.auth.login, activate = h.deps.store.activate;
  h.deps.auth.login = async (b, claim, payload) => {
    const issued = await login(b, claim, payload);
    if (issued === 'INVALID_CREDENTIALS') return issued;
    return { ...issued, verificationClaim: verificationSecret, authorization: admissionSecret };
  };
  h.deps.store.activate = async (b, value) => {
    assert.equal('verificationClaim' in value, false);
    assert.equal('authorization' in value, false);
    return activate(b, value);
  };
  assert.equal((await h.api.login(request(), credentials)).code, 'AUTH_DELIVERY_NOT_ENABLED');
});
