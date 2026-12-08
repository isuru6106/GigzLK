import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdmissionCancellationAdapter, admissionCancellationPath } from './admission-cancellation-adapter.ts';
import { admissionReference, cancellationRegistration, registrationFor } from './admission-recovery.ts';
import type { AdmissionBinding, AdmissionRecoveryAuthorization, Claim } from './ports.ts';
import { deniedDependencies } from './denied.ts';
import { MarketplaceAuth } from './orchestrator.ts';
import { createAuthHandlers } from './http.ts';
import { deferred, harness, prepared, preBinding, request, credentials, origin } from './test-model.ts';

// Synthetic fetch/signing and single-process custody model only. These tests
// neither contact Auth nor verify signatures, TLS, grants or database commits.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function invocation(n = 1) {
  const binding = { ...prepared, operationId: `synthetic-op-${n}`, contextBinding: `synthetic-context-${n}`,
    admission: { namespaceId: uuid(10), epoch: uuid(11), attemptComponent: uuid(20 + n) } };
  const claim = { binding, jobId: `synthetic-job-${n}`, fence: n };
  const authorization = { claim, localAction: 'CANCEL_ADMISSION' as const,
    registration: { ...cancellationRegistration }, worker: { issuer: `urn:synthetic:worker:${n}`,
      subject: `synthetic-worker-${n}`, serviceAudience: 'urn:synthetic:recovery', grantIssuer: 'urn:synthetic:grants' },
    grantId: uuid(30 + n), grantVersion: n };
  return { binding, claim, authorization };
}
function confirmed(binding: AdmissionBinding) { return { ...admissionReference(binding), status: 'AUTH_ADMISSION_CANCELLED' }; }
function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
}
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
function adapter(fetcher: Fetcher, assertionFor: (input: AdmissionRecoveryAuthorization, signal: AbortSignal) => Promise<string> = async () => 'synthetic.assertion.signature') {
  return createAdmissionCancellationAdapter({ authOrigin: 'https://auth.example.test', timeoutMs: 1000, assertionFor, fetcher });
}
const pending = { status: 'RECOVERY_PENDING' };

test('synthetic wire: exact POST, server-only grant selector and original six-field reference', async () => {
  const i = invocation(); let calls = 0;
  const port = adapter(async (url, init) => {
    calls++;
    assert.equal(url, 'https://auth.example.test' + admissionCancellationPath);
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store');
    assert.equal(init.credentials, 'omit'); assert.equal(init.referrerPolicy, 'no-referrer');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Authorization'), 'Bearer synthetic.assertion.signature');
    assert.equal(headers.get('Cache-Control'), 'no-store'); assert.equal(headers.get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(String(init.body)), { grantId: i.authorization.grantId, grantVersion: 1, reference: admissionReference(i.binding) });
    return json(confirmed(i.binding));
  });
  assert.deepEqual(await port.cancelAdmission(i.binding, i.authorization), confirmed(i.binding));
  assert.equal(calls, 1);
});

test('typed local action maps only to scoped Auth CANCEL_LOGIN; unrelated actions cannot dispatch', async () => {
  assert.deepEqual(registrationFor('CANCEL_ADMISSION'), { action: 'CANCEL_LOGIN', scope: 'EXACT_ADMISSION', delegation: 'INDEPENDENT_WORKER' });
  for (const action of ['LOGIN', 'READ_LOGIN_OUTCOME', 'CANCEL_LOGIN', 'LOGOUT']) {
    assert.throws(() => registrationFor(action as 'CANCEL_ADMISSION'));
    const i = invocation(); let calls = 0;
    const port = adapter(async () => { calls++; return json(confirmed(i.binding)); });
    const invalid = { ...i.authorization, localAction: action } as AdmissionRecoveryAuthorization;
    assert.deepEqual(await port.cancelAdmission(i.binding, invalid), pending); assert.equal(calls, 0);
  }
});

test('each mismatched/missing original reference field and wrong/missing status stays pending', async () => {
  const i = invocation();
  for (const field of ['callerIssuer', 'audience', 'contextBinding', 'namespaceId', 'epoch', 'attemptComponent', 'status']) {
    for (const missing of [false, true]) {
      const body: Record<string, unknown> = confirmed(i.binding);
      if (missing) delete body[field]; else body[field] = 'different';
      assert.deepEqual(await adapter(async () => json(body)).cancelAdmission(i.binding, i.authorization), pending, `${field}/${missing}`);
    }
  }
});

test('strict bounded response parser rejects duplicate/extra fields, invalid UTF-8, malformed and oversized JSON', async () => {
  const i = invocation(); const good = JSON.stringify(confirmed(i.binding));
  const invalid: BodyInit[] = ['{', 'null', '[]', good.slice(0, -1) + ',}',
    good.replace('{', '{"status":"wrong",'), '/* comment */' + good,
    JSON.stringify({ ...confirmed(i.binding), grantId: i.authorization.grantId }),
    JSON.stringify({ ...confirmed(i.binding), accessToken: 'synthetic-access-secret' }),
    good + ' '.repeat(4097), new Uint8Array([0xff])];
  for (const body of invalid) {
    const port = adapter(async () => new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }));
    assert.deepEqual(await port.cancelAdmission(i.binding, i.authorization), pending);
  }
  for (const headers of [{ 'Content-Type': 'text/plain' }, { 'Cache-Control': 'public' }] as Record<string, string>[]) {
    assert.deepEqual(await adapter(async () => json(confirmed(i.binding), 200, headers)).cancelAdmission(i.binding, i.authorization), pending);
  }
});

test('non-success HTTP, redirects and network failure remain pending without retry', async () => {
  const i = invocation();
  for (const status of [201, 204, 301, 307, 400, 401, 403, 404, 429, 500, 503]) {
    let calls = 0;
    const port = adapter(async () => { calls++; return status === 204 ? new Response(null, { status }) : json(confirmed(i.binding), status); });
    assert.deepEqual(await port.cancelAdmission(i.binding, i.authorization), pending); assert.equal(calls, 1);
  }
  const redirect = json(confirmed(i.binding)); Object.defineProperty(redirect, 'redirected', { value: true });
  assert.deepEqual(await adapter(async () => redirect).cancelAdmission(i.binding, i.authorization), pending);
  assert.deepEqual(await adapter(async () => { throw Error('synthetic network failure'); }).cancelAdmission(i.binding, i.authorization), pending);
});

test('deadline bounds signing, fetch and response reading, aborts and never dispatches late signing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const phase of ['signing', 'fetch', 'body']) {
    const i = invocation(); const entered = deferred<void>(); const release = deferred<string>(); let calls = 0;
    let signal: AbortSignal | undefined;
    const port = adapter(async (_url, init) => {
      calls++; signal = init.signal!;
      if (phase === 'fetch') { entered.resolve(); return new Promise<Response>(() => {}); }
      return new Response(new ReadableStream({ start() { entered.resolve(); } }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }, async (_input, supplied) => {
      signal = supplied;
      if (phase === 'signing') { entered.resolve(); return release.promise; }
      return 'synthetic.assertion.signature';
    });
    const result = port.cancelAdmission(i.binding, i.authorization); await entered.promise;
    t.mock.timers.tick(1000);
    assert.deepEqual(await result, pending); assert.equal(signal?.aborted, true);
    release.resolve('synthetic.assertion.signature'); await Promise.resolve(); await Promise.resolve();
    assert.equal(calls, phase === 'signing' ? 0 : 1);
  }
});

test('missing, mismatched, malformed or default-denying worker authority prevents dispatch', async () => {
  let calls = 0; const i = invocation();
  const port = adapter(async () => { calls++; return json(confirmed(i.binding)); });
  assert.deepEqual(await port.cancelAdmission(i.binding), pending);
  for (const patch of [
    { grantId: i.authorization.grantId.toUpperCase().replace('00000000', 'AAAAAAAA') },
    { grantVersion: 0 }, { grantVersion: 2147483648 }, { grantVersion: '1' },
    { worker: undefined }, { worker: { ...i.authorization.worker, serviceAudience: 'MARKETPLACE' } },
    { registration: { ...cancellationRegistration, scope: 'ALL' } },
    { claim: { ...i.claim, jobId: 'another-job', binding: { ...i.binding, operationId: 'wrong-operation' } } },
    { claim: { ...i.claim, binding: { ...i.binding, contextBinding: 'different-context' } } },
  ]) {
    assert.deepEqual(await port.cancelAdmission(i.binding, { ...i.authorization, ...patch } as AdmissionRecoveryAuthorization), pending);
  }
  const invalidBindings = [
    { ...i.binding, contextBinding: ' leading' }, { ...i.binding, callerIssuer: 'bad\u0000issuer' },
    { ...i.binding, admission: { ...i.binding.admission, namespaceId: 'not-a-uuid' } },
  ];
  for (const binding of invalidBindings) {
    assert.deepEqual(await port.cancelAdmission(binding, { ...i.authorization, claim: { ...i.claim, binding } }), pending);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await createAdmissionCancellationAdapter().cancelAdmission(i.binding, i.authorization), pending);
  for (const authOrigin of ['http://auth.example.test', 'https://user:pass@auth.example.test', 'https://auth.example.test/path', 'https://auth.example.test/']) {
    const disabled = createAdmissionCancellationAdapter({ authOrigin, timeoutMs: 1000, assertionFor: async () => 'synthetic.assertion.signature', fetcher: async () => { calls++; return json(confirmed(i.binding)); } });
    assert.deepEqual(await disabled.cancelAdmission(i.binding, i.authorization), pending);
  }
  await assert.rejects(deniedDependencies.authority.admissionRecovery(i.claim, 'CANCEL_ADMISSION'));
  assert.equal(calls, 0);
});

test('overlapping invocations snapshot nested caller objects before signing and cannot exchange grants/references', async () => {
  const first = invocation(1), second = invocation(2);
  const expected = [structuredClone(first), structuredClone(second)];
  const entered = [deferred<void>(), deferred<void>()], release = [deferred<void>(), deferred<void>()];
  const seen: AdmissionRecoveryAuthorization[] = []; const bodies: unknown[] = [];
  const port = adapter(async (_url, init) => {
    const body = JSON.parse(String(init.body)); bodies.push(body);
    const index = body.grantVersion - 1;
    assert.deepEqual(body, { grantId: expected[index].authorization.grantId, grantVersion: index + 1, reference: admissionReference(expected[index].binding) });
    return json(confirmed(expected[index].binding));
  }, async input => {
    const index = input.grantVersion - 1; seen[index] = input;
    assert.ok(Object.isFrozen(input) && Object.isFrozen(input.worker) && Object.isFrozen(input.registration));
    assert.ok(Object.isFrozen(input.claim) && Object.isFrozen(input.claim.binding) && Object.isFrozen((input.claim.binding as AdmissionBinding).admission));
    entered[index].resolve(); await release[index].promise;
    return 'synthetic.assertion.signature';
  });
  const results = [port.cancelAdmission(first.binding, first.authorization), port.cancelAdmission(second.binding, second.authorization)];
  await Promise.all(entered.map(barrier => barrier.promise));
  for (const input of [first, second]) {
    input.binding.contextBinding = 'mutated'; input.binding.admission.attemptComponent = uuid(999);
    input.authorization.grantId = uuid(999); input.authorization.worker.subject = 'mutated';
    input.authorization.claim.jobId = 'mutated'; input.authorization.registration.action = 'LOGIN' as 'CANCEL_LOGIN';
  }
  release[1].resolve(); assert.deepEqual(await results[1], confirmed(expected[1].binding));
  release[0].resolve(); assert.deepEqual(await results[0], confirmed(expected[0].binding));
  assert.equal(bodies.length, 2); assert.notEqual(seen[0], seen[1]);
  assert.equal(seen[0].worker.subject, expected[0].authorization.worker.subject);
  assert.equal(seen[1].claim.jobId, expected[1].claim.jobId);
  assert.deepEqual(await port.cancelAdmission(expected[0].binding), pending); // no previous invocation authority retained
});

async function recovery() {
  const h = harness(); h.model.prepareUncertain = true;
  await h.api.login(request(), credentials); h.model.fenceLocally();
  const claim: Claim = { binding: h.model.record!.admission!, jobId: 'synthetic-job', fence: 1 };
  return { ...h, claim };
}
test('adapter/coordinator: every invalid/uncertain result retains original synthetic durable intent and disabled fence', async () => {
  for (const outcome of ['bad-scope', 'denied', 'network', 'malformed', 'local-uncertain']) {
    const h = await recovery(); const original = structuredClone(h.model.record);
    let completeCalls = 0; const complete = h.deps.store.complete;
    h.deps.store.complete = async claim => { completeCalls++; return complete(claim); };
    h.deps.auth.cancelAdmission = adapter(async () => {
      if (outcome === 'network') throw Error('synthetic failure');
      if (outcome === 'denied') return json({ outcome: 'UNCONFIRMED' }, 403);
      if (outcome === 'malformed') return new Response('{');
      return json(outcome === 'bad-scope' ? { ...confirmed(prepared), epoch: uuid(999) } : confirmed(prepared));
    }).cancelAdmission;
    h.model.completionUncertain = outcome === 'local-uncertain';
    assert.equal(await h.api.reconcile(h.claim), false);
    assert.deepEqual(h.model.record, original); assert.equal(h.model.record?.reconciliation, true);
    assert.equal(h.model.recordState(), 'DISABLED'); assert.equal(h.model.selection, null);
    assert.equal(completeCalls, outcome === 'local-uncertain' ? 1 : 0);
    const reserved = h.calls.reserve;
    assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_RECOVERY_REQUIRED');
    assert.equal(h.calls.reserve, reserved + 1); assert.equal(h.calls.component, 1);
    assert.equal(h.calls.consume, 0); assert.equal(h.calls.login, 0);
  }
});

test('adapter/coordinator: Auth success waits for conditional local completion; retry gets fresh authority for same business identity', async () => {
  const h = await recovery(); const release = deferred<boolean>(), completing = deferred<void>();
  const complete = h.deps.store.complete;
  h.deps.store.complete = async claim => { completing.resolve(); if (!await release.promise) return false; return complete(claim); };
  const bodies: Record<string, unknown>[] = [];
  const resolve = h.deps.authority.admissionRecovery; let generation = 0;
  h.deps.authority.admissionRecovery = async (claim, action) => ({ ...await resolve(claim, action), grantId: uuid(100 + ++generation), grantVersion: generation });
  h.deps.auth.cancelAdmission = adapter(async (_url, init) => { bodies.push(JSON.parse(String(init.body))); return json(confirmed(prepared)); }).cancelAdmission;
  const first = h.api.reconcile(h.claim); await completing.promise;
  assert.equal(h.model.record?.reconciliation, true); assert.equal(h.model.recordState(), 'DISABLED');
  release.resolve(false); assert.equal(await first, false);
  h.deps.store.complete = complete;
  assert.equal(await h.api.reconcile(h.claim), true);
  assert.equal(h.model.record?.reconciliation, false); assert.equal(h.model.recordState(), 'DISABLED');
  assert.equal(h.model.selection, null); assert.equal(bodies.length, 2);
  assert.notEqual(bodies[0].grantId, bodies[1].grantId); assert.deepEqual(bodies[0].reference, bodies[1].reference);
  assert.equal(h.model.record?.binding.operationId, preBinding.operationId);
  assert.equal(h.calls.component, 1); assert.equal(h.calls.consume, 0); assert.equal(h.calls.login, 0);
});

test('coordinator snapshots resolved authority before store waits; missing authority and stale/local-active claims cannot dispatch', async () => {
  const h = await recovery(); const entered = deferred<void>(), release = deferred<void>();
  const resolve = h.deps.authority.admissionRecovery;
  const owned = structuredClone(await resolve(h.claim, 'CANCEL_ADMISSION'));
  h.deps.authority.admissionRecovery = async () => owned;
  const current = h.deps.store.isCurrentClaim;
  h.deps.store.isCurrentClaim = async claim => { entered.resolve(); await release.promise; return current(claim); };
  h.deps.auth.cancelAdmission = adapter(async (_url, init) => {
    assert.equal(JSON.parse(String(init.body)).grantId, uuid(4)); return json(confirmed(prepared));
  }).cancelAdmission;
  const result = h.api.reconcile(h.claim); await entered.promise;
  Object.assign(owned, { grantId: uuid(999) }); Object.assign(owned.worker, { subject: 'mutated' });
  release.resolve(); assert.equal(await result, true);
  for (const reason of ['authority', 'stale', 'local-active']) {
    const denied = await recovery(); let calls = 0;
    denied.deps.auth.cancelAdmission = adapter(async () => { calls++; return json(confirmed(prepared)); }).cancelAdmission;
    if (reason === 'authority') denied.deps.authority.admissionRecovery = deniedDependencies.authority.admissionRecovery;
    if (reason === 'stale') denied.model.supersedeClaim();
    if (reason === 'local-active') denied.deps.store.isDisabledForRecovery = async () => false;
    assert.equal(await denied.api.reconcile(denied.claim), false); assert.equal(calls, 0);
    assert.equal(denied.model.record?.reconciliation, true);
  }
});

test('browser response allowlist and production defaults expose no authority or credentials', async () => {
  const h = harness(); h.model.seed();
  h.deps.auth.cancel = async () => { throw Error('synthetic grantId/grantVersion/assertion/password/privateKey'); };
  const result = await createAuthHandlers(h.deps, origin).logout(new Request(origin + '/logout', { method: 'POST', headers: { origin } }));
  assert.equal(result.status, 202); assert.equal(result.headers.get('set-cookie'), null);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await result.json(), { code: 'BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING' });
  const i = invocation(); assert.equal(await new MarketplaceAuth(deniedDependencies).reconcile(i.claim), false);
});

test('adapter/coordinator timeout preserves the exact original recovery record without completion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await recovery(); const original = structuredClone(h.model.record); const entered = deferred<void>();
  let completion = 0;
  h.deps.store.complete = async () => { completion++; return true; };
  h.deps.auth.cancelAdmission = adapter(async () => { entered.resolve(); return new Promise<Response>(() => {}); }).cancelAdmission;
  const result = h.api.reconcile(h.claim); await entered.promise; t.mock.timers.tick(1000);
  assert.equal(await result, false); assert.equal(completion, 0); assert.deepEqual(h.model.record, original);
});

test('coordinator rejects authority for a different job, fence, operation or original admission', async () => {
  for (const field of ['jobId', 'fence', 'operationId', 'attemptComponent']) {
    const h = await recovery(); const resolve = h.deps.authority.admissionRecovery; let dispatches = 0;
    h.deps.authority.admissionRecovery = async (claim, action) => {
      const auth = structuredClone(await resolve(claim, action));
      const altered: Claim = { ...auth.claim,
        jobId: field === 'jobId' ? 'different-job' : auth.claim.jobId,
        fence: field === 'fence' ? auth.claim.fence + 1 : auth.claim.fence,
        binding: { ...prepared, operationId: field === 'operationId' ? 'different-operation' : prepared.operationId,
          admission: { ...prepared.admission, attemptComponent: field === 'attemptComponent' ? uuid(999) : prepared.admission.attemptComponent } } };
      return { ...auth, claim: altered };
    };
    h.deps.auth.cancelAdmission = adapter(async () => { dispatches++; return json(confirmed(prepared)); }).cancelAdmission;
    assert.equal(await h.api.reconcile(h.claim), false); assert.equal(dispatches, 0);
    assert.equal(h.model.record?.reconciliation, true);
  }
});
