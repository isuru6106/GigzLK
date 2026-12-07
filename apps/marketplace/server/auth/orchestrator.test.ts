import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MarketplaceAuth, sameBinding } from './orchestrator.ts';
import { deniedDependencies } from './denied.ts';
import { createAuthHandlers } from './http.ts';
import type { Access, Binding, Claim, Dependencies, Grant, Outcome, Selection } from './ports.ts';

// SYNTHETIC state model only: one JS process, no database, encryption, real
// grants, signatures, cookie delivery or browser ordering guarantees.
const origin = 'https://marketplace.example.test';
const now = 1_800_000_000_000;
const binding: Binding = Object.freeze({ callerIssuer: 'urn:synthetic:marketplace-bff', serviceAudience: 'urn:synthetic:auth-internal', application: 'MARKETPLACE', contextBinding: 'synthetic-original-binding', operationId: 'synthetic-original-operation', attemptId: 'synthetic-original-attempt', epoch: 'synthetic-epoch', generation: 3 });
const credentials = { email: 'learner@example.test', password: 'synthetic-password-never-real' };
const access: Access = { binding, audience: 'marketplace', sessionId: 'synthetic-session', accessToken: 'synthetic-access-token-never-real', accessExpiresAt: now + 60_000, sessionExpiresAt: now + 120_000 };
const authenticated: Grant = { binding, kind: 'AUTHENTICATED', authenticatedContextId: 'synthetic-fresh-authenticated-context' };
function request(path = '/login', body: unknown = credentials, suppliedOrigin = origin) {
  return new Request(origin + path, { method: 'POST', headers: { origin: suppliedOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function harness() {
  let record: { binding: Binding; state: 'PENDING' | 'ACTIVE' | 'DISABLED'; reconciliation: boolean } | null = null;
  let selected: Selection | null = null;
  let fence = 1;
  const calls = { login: 0, current: 0, cancel: 0, activate: 0, reserve: 0, payload: 0 };
  let grant: Grant = { binding, kind: 'ANONYMOUS' };
  const model = {
    reserveUncertain: false, activationUncertain: false, disableUncertain: false, keyMissing: false,
    staleClaim: false, completionUncertain: false, denyRecovery: false,
    get record() { return record; },
    recordState() { return record?.state; },
    get selection() { return selected; },
    set selection(value: Selection | null) { selected = value; },
    get grant() { return grant; }, set grant(value: Grant) { grant = value; },
    supersedeClaim() { fence++; },
    seed() { record = { binding, state: 'ACTIVE', reconciliation: true }; selected = { ...access, authenticatedContextId: authenticated.authenticatedContextId! }; grant = authenticated; },
  };
  const deps: Dependencies = {
    callerIssuer: binding.callerIssuer, serviceAudience: binding.serviceAudience, now: () => now,
    authority: {
      authorize: async () => grant,
      requireCsrf: async () => {},
      requirePayloadBinding: async () => { calls.payload++; },
      requireRecovery: async () => { if (model.denyRecovery) throw Error('Denied'); },
    },
    store: {
      reserve: async b => {
        calls.reserve++;
        if (record) {
          if (!sameBinding(record.binding, b)) throw Error('Binding changed');
          return record.state === 'DISABLED' ? 'FENCED' : 'DUPLICATE';
        }
        record = { binding: b, state: 'PENDING', reconciliation: true };
        if (model.reserveUncertain) throw Error('Lost commit acknowledgement');
        return 'RESERVED';
      },
      activate: async (b, value) => {
        calls.activate++;
        if (model.keyMissing) throw Error('Key unavailable');
        if (!record || record.state !== 'PENDING' || !sameBinding(b, record.binding)) return 'FENCED';
        record.state = 'ACTIVE';
        selected = { ...value, authenticatedContextId: authenticated.authenticatedContextId! };
        return model.activationUncertain ? 'UNCERTAIN' : 'COMMITTED';
      },
      select: async g => selected && g.kind === 'AUTHENTICATED' && g.authenticatedContextId === selected.authenticatedContextId && record?.state === 'ACTIVE' ? selected : null,
      disable: async g => {
        if (!record || !sameBinding(g.binding, record.binding)) throw Error('Unresolved');
        record.state = 'DISABLED'; record.reconciliation = true; selected = null;
        return model.disableUncertain ? 'UNCERTAIN' : 'COMMITTED';
      },
      claim: async b => ({ binding: b, jobId: 'synthetic-job', fence }),
      isCurrentClaim: async claim => !model.staleClaim && claim.fence === fence && !!record?.reconciliation,
      complete: async claim => {
        if (model.completionUncertain) throw Error('Lost commit acknowledgement');
        if (claim.fence !== fence || !record?.reconciliation) return false;
        record.reconciliation = false;
        return true;
      },
    },
    auth: {
      login: async () => { calls.login++; return access; },
      current: async () => { calls.current++; return { audience: 'marketplace', sessionId: access.sessionId, status: 'ACTIVE' }; },
      lookup: async () => ({ attemptId: binding.attemptId, attemptState: 'COMMITTED', session: { sessionId: access.sessionId, validity: 'INVALID' } }),
      cancel: async b => { calls.cancel++; return { attemptId: b.attemptId, status: 'AUTH_ATTEMPT_CANCELLED' }; },
    },
  };
  return { model, calls, deps, api: new MarketplaceAuth(deps) };
}

test('production ports deny every authority, store and Auth action', async () => {
  for (const group of [deniedDependencies.authority, deniedDependencies.store, deniedDependencies.auth]) {
    for (const method of Object.values(group)) await assert.rejects(() => method());
  }
  const api = new MarketplaceAuth(deniedDependencies);
  assert.equal((await api.login(request(), credentials)).status, 503);
  assert.equal((await api.session(new Request(origin))).status, 503);
  assert.equal((await api.logout(request())).status, 503);
});

test('application, caller and assertion-service audience are checked separately', async () => {
  for (const change of [{ application: 'ADMIN' }, { callerIssuer: 'other-bff' }, { serviceAudience: 'marketplace' }, { serviceAudience: 'other-auth' }, { generation: -1 }]) {
    const h = harness();
    h.model.grant = { ...h.model.grant, binding: { ...binding, ...change } as Binding };
    assert.equal((await h.api.login(request(), credentials)).status, 503);
    assert.equal(h.calls.reserve, 0); assert.equal(h.calls.login, 0);
  }
});

test('payload authority denial occurs before reservation/password dispatch', async () => {
  const h = harness();
  h.deps.authority.requirePayloadBinding = async () => { throw Error('Payload not authorised'); };
  assert.equal((await h.api.login(request(), credentials)).status, 503);
  assert.equal(h.calls.reserve, 0); assert.equal(h.calls.login, 0);
});

test('two synthetic replicas/tabs share one reservation; duplicates cannot issue or replay', async () => {
  const h = harness();
  const second = new MarketplaceAuth(h.deps);
  const results = await Promise.all([h.api.login(request(), credentials), second.login(request(), credentials)]);
  assert.equal(h.calls.login, 1); assert.equal(h.calls.activate, 1);
  assert.ok(results.some(r => r.code === 'SIGN_IN_RECOVERY_REQUIRED'));
  assert.ok(results.some(r => r.code === 'AUTH_DELIVERY_NOT_ENABLED'));
  assert.equal((await second.login(request(), credentials)).status, 409);
  assert.equal(h.calls.login, 1);
  assert.equal(JSON.stringify(results).includes(access.accessToken), false);
  assert.equal(JSON.stringify(h.model.record).includes(credentials.password), false);
});

test('same operation cannot be rebound to another context, attempt, generation or epoch', async () => {
  for (const change of [{ contextBinding: 'other' }, { attemptId: 'other' }, { epoch: 'other' }, { generation: 4 }]) {
    const h = harness(); await h.api.login(request(), credentials);
    h.model.grant = { ...h.model.grant, binding: { ...binding, ...change } };
    assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
    assert.equal(h.calls.login, 1);
  }
});

test('lost reservation acknowledgement never dispatches and retry cannot replace it', async () => {
  const h = harness(); h.model.reserveUncertain = true;
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.calls.login, 0); assert.equal(h.model.record?.reconciliation, true);
  h.model.reserveUncertain = false;
  assert.equal((await h.api.login(request(), credentials)).status, 409);
  assert.equal(h.calls.login, 0);
});

test('lost Auth response preserves original unresolved record and never retries verification', async () => {
  const h = harness();
  h.deps.auth.login = async () => { h.calls.login++; throw Error('Lost after Auth commit'); };
  assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
  assert.equal(h.model.record?.binding.attemptId, binding.attemptId);
  assert.equal(h.model.record?.reconciliation, true);
  await h.api.login(request(), credentials);
  assert.equal(h.calls.login, 1); assert.equal(h.calls.activate, 0);
});

test('uncertain custody commit, missing key and wrong-bound issuance produce no delivery', async () => {
  for (const failure of ['uncertain', 'key', 'binding', 'expired'] as const) {
    const h = harness();
    h.model.activationUncertain = failure === 'uncertain'; h.model.keyMissing = failure === 'key';
    if (failure === 'binding') h.deps.auth.login = async () => ({ ...access, binding: { ...binding, attemptId: 'other' } });
    if (failure === 'expired') h.deps.auth.login = async () => ({ ...access, accessExpiresAt: now });
    assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
    assert.equal(h.model.record?.reconciliation, true);
  }
});

test('anonymous/recovery contexts cannot select later authenticated credentials', async () => {
  const h = harness(); await h.api.login(request(), credentials);
  for (const kind of ['ANONYMOUS', 'RECOVERY'] as const) {
    h.model.grant = { binding, kind };
    assert.equal((await h.api.session(new Request(origin))).status, 503);
    assert.equal(h.calls.current, 0);
  }
});

test('current-session lookup uses authoritative Auth and rechecks local disabling after IO', async () => {
  const h = harness(); h.model.seed();
  assert.equal((await h.api.session(new Request(origin))).code, 'AUTHENTICATED');
  const entered = deferred<void>(), released = deferred<void>();
  h.deps.auth.current = async () => { entered.resolve(); await released.promise; return { audience: 'marketplace', sessionId: access.sessionId, status: 'ACTIVE' }; };
  const pending = h.api.session(new Request(origin)); await entered.promise;
  await h.api.logout(new Request(origin, { method: 'POST' })); released.resolve();
  assert.equal((await pending).status, 401);
});

test('read-time expiry, wrong Auth session and unavailable selection never fall back', async () => {
  for (const failure of ['expired', 'wrong', 'store', 'auth'] as const) {
    const h = harness(); h.model.seed();
    if (failure === 'expired') h.model.selection = { ...h.model.selection!, accessExpiresAt: now };
    if (failure === 'wrong') h.deps.auth.current = async () => ({ audience: 'marketplace', sessionId: 'other', status: 'ACTIVE' });
    if (failure === 'store') h.deps.store.select = async () => { throw Error('Store down'); };
    if (failure === 'auth') h.deps.auth.current = async () => { throw Error('Auth down'); };
    assert.notEqual((await h.api.session(new Request(origin))).status, 200);
  }
});

test('historical committed outcome and current INVALID validity stay separate', async () => {
  const h = harness();
  const result = await h.api.history(new Request(origin));
  assert.deepEqual(result, { attemptState: 'COMMITTED', currentValidity: 'INVALID' });
  assert.equal(h.calls.login, 0); assert.equal(h.calls.reserve, 0);
});

test('missing, denied, unavailable and wrong-bound outcome never authorise replacement', async () => {
  for (const failure of ['missing', 'denied', 'unavailable', 'wrong']) {
    const h = harness();
    h.deps.auth.lookup = async () => {
      if (failure !== 'wrong') throw Error(failure);
      return { attemptId: 'wrong', attemptState: 'CANCELLED', session: null };
    };
    await assert.rejects(() => h.api.history(new Request(origin)));
    assert.equal(h.calls.login, 0); assert.equal(h.calls.reserve, 0);
  }
});

test('uncertain local disabling never claims success or dispatches Auth cancellation', async () => {
  const h = harness(); h.model.seed(); h.model.disableUncertain = true;
  assert.equal((await h.api.logout(new Request(origin, { method: 'POST' }))).code, 'LOGOUT_UNCONFIRMED');
  assert.equal(h.calls.cancel, 0); assert.equal(h.model.record?.state, 'DISABLED');
});

test('Auth revocation failure, missing state or uncertain completion leaves durable work pending', async () => {
  for (const failure of ['unavailable', 'missing', 'wrong', 'completion', 'grant'] as const) {
    const h = harness(); h.model.seed();
    if (failure === 'unavailable' || failure === 'missing') h.deps.auth.cancel = async () => { throw Error(failure); };
    if (failure === 'wrong') h.deps.auth.cancel = async () => ({ attemptId: 'other', status: 'AUTH_ATTEMPT_CANCELLED' });
    h.model.completionUncertain = failure === 'completion'; h.model.denyRecovery = failure === 'grant';
    assert.equal((await h.api.logout(new Request(origin, { method: 'POST' }))).code, 'BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING');
    assert.equal(h.model.record?.state, 'DISABLED'); assert.equal(h.model.selection, null);
    assert.equal(h.model.record?.reconciliation, true);
  }
});

test('reconciliation uses independent grant and current fenced claim, never installs credentials', async () => {
  const h = harness(); h.model.seed(); h.model.staleClaim = true;
  assert.equal((await h.api.logout(new Request(origin, { method: 'POST' }))).status, 202);
  assert.equal(h.calls.cancel, 0);
  h.model.staleClaim = false;
  const claim: Claim = { binding, jobId: 'synthetic-job', fence: 1 };
  assert.equal(await h.api.reconcile(claim), true);
  assert.equal(h.model.record?.state, 'DISABLED'); assert.equal(h.model.selection, null);
  h.model.supersedeClaim();
  assert.equal(await h.api.reconcile(claim), false);
  assert.equal(h.calls.cancel, 1);
});

test('logout fences delayed activation in either synthetic execution order', async () => {
  for (const activateFirst of [true, false]) {
    const h = harness();
    const entered = deferred<void>(), released = deferred<void>();
    const activate = h.deps.store.activate;
    h.deps.store.activate = async (b, a) => { entered.resolve(); await released.promise; return activate(b, a); };
    const login = h.api.login(request(), credentials); await entered.promise;
    // Synthetic authority explicitly authorises this linked-operation fence;
    // this does not establish a real browser continuity mechanism.
    h.model.grant = authenticated;
    if (activateFirst) { released.resolve(); await login; }
    assert.equal((await h.api.logout(new Request(origin, { method: 'POST' }))).code, 'LOGOUT_COMPLETE');
    if (!activateFirst) { released.resolve(); assert.equal((await login).code, 'SIGN_IN_UNCONFIRMED'); }
    assert.equal(h.model.record?.state, 'DISABLED'); assert.equal(h.model.selection, null);
  }
});

test('retired/missing operation and wrong-context logout cannot recreate a reference', async () => {
  const h = harness(); h.model.grant = authenticated;
  assert.equal((await h.api.logout(new Request(origin, { method: 'POST' }))).code, 'LOGOUT_UNCONFIRMED');
  assert.equal(h.model.record, null); assert.equal(h.calls.cancel, 0);
  h.model.seed(); h.model.grant = { ...authenticated, binding: { ...binding, contextBinding: 'other' } };
  assert.equal((await h.api.logout(new Request(origin, { method: 'POST' }))).code, 'LOGOUT_UNCONFIRMED');
  assert.equal(h.model.recordState(), 'ACTIVE'); assert.equal(h.calls.cancel, 0);
});

test('HTTP defaults deny, set no-store and never emit cookies or secrets', async () => {
  const handlers = createAuthHandlers(deniedDependencies, origin);
  for (const [name, req] of [['login', request()], ['logout', request('/logout')], ['session', new Request(origin)]] as const) {
    const response = await handlers[name](req);
    assert.equal(response.status, 503); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.has('set-cookie'), false);
    const text = await response.text();
    for (const secret of [credentials.password, credentials.email, access.accessToken, binding.attemptId]) assert.equal(text.includes(secret), false);
  }
});

test('HTTP exact Origin and CSRF are independent and checked before credential reads', async () => {
  const h = harness(); const handlers = createAuthHandlers(h.deps, origin);
  for (const value of ['', 'null', 'https://attacker.example.test', origin + '.attacker.test', origin + ', https://attacker.test']) {
    const result = await handlers.login(request('/login', credentials, value));
    assert.equal(result.status, 403); assert.equal(h.calls.reserve, 0);
  }
  h.deps.authority.requireCsrf = async () => { throw Error('No CSRF authority'); };
  const req = request(); assert.equal((await handlers.login(req)).status, 503);
  assert.equal(req.bodyUsed, false); assert.equal(h.calls.login, 0);
});

test('CSRF proof is validated against the same resolved context/action before reading password', async () => {
  const h = harness();
  let supplied: Grant | undefined;
  h.deps.authority.requireCsrf = async (req, action, grant) => {
    supplied = grant;
    assert.equal(action, 'LOGIN');
    if (req.headers.get('x-synthetic-csrf-context') !== grant.binding.contextBinding) throw Error('CSRF binding mismatch');
  };
  const handlers = createAuthHandlers(h.deps, origin);
  const wrong = request(); wrong.headers.set('x-synthetic-csrf-context', 'other-context');
  assert.equal((await handlers.login(wrong)).status, 503);
  assert.equal(wrong.bodyUsed, false); assert.equal(h.calls.reserve, 0);
  assert.equal(supplied?.binding.contextBinding, binding.contextBinding);
  const right = request(); right.headers.set('x-synthetic-csrf-context', binding.contextBinding);
  assert.equal((await handlers.login(right)).status, 503); // custody without approved delivery
  assert.equal(h.calls.login, 1);
});

test('logout rejects body selectors before disabling and malformed UTF-8 cannot reach Auth', async () => {
  const h = harness(); h.model.seed();
  const handlers = createAuthHandlers(h.deps, origin);
  assert.equal((await handlers.logout(request('/logout', { attemptId: 'browser-picked' }))).status, 400);
  assert.equal(h.model.recordState(), 'ACTIVE'); assert.equal(h.calls.cancel, 0);
  h.model.grant = { binding, kind: 'ANONYMOUS' };
  const invalid = new Request(origin + '/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: new Uint8Array([0xff]) });
  assert.equal((await handlers.login(invalid)).status, 400); assert.equal(h.calls.login, 0);
});

test('HTTP request allowlist rejects duplicates, extra identities, malformed/oversize payloads', async () => {
  for (const body of [JSON.stringify({ ...credentials, audience: 'admin' }), JSON.stringify({ ...credentials, operationId: 'browser-picked' }), '{"email":"a","email":"b","password":"x"}', '{"email":"a", "password":"b",}', '{/*comment*/"email":"a","password":"b"}', JSON.stringify({ email: 'a', password: 'x'.repeat(5000) }), '[]', 'null']) {
    const h = harness();
    const req = new Request(origin + '/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body });
    const result = await createAuthHandlers(h.deps, origin).login(req);
    assert.equal(result.status, 400); assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(h.calls.login, 0); assert.equal(h.calls.reserve, 0);
  }
});

test('HTTP allowlists successful metadata and never clears cookies after logout', async () => {
  const h = harness(); const handlers = createAuthHandlers(h.deps, origin);
  const login = await handlers.login(request());
  assert.deepEqual(await login.json(), { code: 'AUTH_DELIVERY_NOT_ENABLED' });
  assert.equal(login.headers.has('set-cookie'), false);
  h.model.grant = authenticated;
  const session = await handlers.session(new Request(origin + '/session'));
  assert.deepEqual(await session.json(), { code: 'AUTHENTICATED' });
  const logout = await handlers.logout(new Request(origin + '/logout', { method: 'POST', headers: { origin } }));
  assert.deepEqual(await logout.json(), { code: 'LOGOUT_COMPLETE' });
  assert.equal(logout.headers.get('cache-control'), 'no-store');
  assert.equal(logout.headers.has('set-cookie'), false);
});

test('an unconfigured/invalid origin or unsupported method never reaches login', async () => {
  for (const configured of [undefined, 'https://marketplace.example.test/', 'http://public.example.test', 'file:///tmp/']) {
    const h = harness(); const handlers = createAuthHandlers(h.deps, configured);
    assert.equal((await handlers.login(request())).status, 503); assert.equal(h.calls.login, 0);
  }
  const h = harness();
  assert.equal((await createAuthHandlers(h.deps, origin).login(new Request(origin))).status, 405);
});

// Ensures the metadata adapter type remains separate from credentials.
const historicalExample: Outcome = { attemptId: binding.attemptId, attemptState: 'CANCELLED', session: null };
assert.equal('accessToken' in historicalExample, false);
