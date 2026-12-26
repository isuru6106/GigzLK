import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MarketplaceAuth } from './orchestrator.ts';
import { deniedDependencies } from './denied.ts';
import { createAuthHandlers } from './http.ts';
import type { Claim, Grant, Outcome, PreAdmissionBinding } from './ports.ts';
import { origin, now, binding, preBinding, credentials, access, authenticated, request, deferred, harness } from './test-model.ts';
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
  for (const change of [{ application: 'ADMIN' }, { callerIssuer: 'other-bff' }, { serviceAudience: 'marketplace' }, { serviceAudience: 'other-auth' }, { selectionGeneration: -1 }]) {
    const h = harness();
    h.model.grant = { kind: 'ANONYMOUS', binding: { ...preBinding, ...change } as PreAdmissionBinding };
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

test('same operation cannot be rebound to another context, operation, generation or BFF epoch', async () => {
  for (const change of [{ contextBinding: 'other' }, { operationId: 'other' }, { bffEpoch: 'other' }, { selectionGeneration: 4 }]) {
    const h = harness(); await h.api.login(request(), credentials);
    h.model.grant = { kind: 'ANONYMOUS', binding: { ...preBinding, ...change } };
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
  assert.equal(h.model.record?.association?.admission.attemptId, binding.admission.attemptId);
  assert.equal(h.model.record?.reconciliation, true);
  await h.api.login(request(), credentials);
  assert.equal(h.calls.login, 1); assert.equal(h.calls.activate, 0);
});

test('uncertain custody commit, missing key and wrong-bound issuance produce no delivery', async () => {
  for (const failure of ['uncertain', 'key', 'binding', 'expired'] as const) {
    const h = harness();
    h.model.activationUncertain = failure === 'uncertain'; h.model.keyMissing = failure === 'key';
    if (failure === 'binding') h.deps.auth.login = async () => ({ ...access, binding: { ...binding, admission: { ...binding.admission, attemptId: 'other' } } });
    if (failure === 'expired') h.deps.auth.login = async () => ({ ...access, accessExpiresAt: now });
    assert.equal((await h.api.login(request(), credentials)).code, 'SIGN_IN_UNCONFIRMED');
    assert.equal(h.model.record?.reconciliation, true);
  }
});

test('anonymous/recovery contexts cannot select later authenticated credentials', async () => {
  const h = harness(); await h.api.login(request(), credentials);
  for (const kind of ['ANONYMOUS', 'RECOVERY'] as const) {
    h.model.grant = kind === 'ANONYMOUS' ? { binding: preBinding, kind } : { binding, kind };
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
  h.model.grant = { binding, kind: 'RECOVERY' };
  const result = await h.api.history(new Request(origin));
  assert.deepEqual(result, { attemptState: 'COMMITTED', currentValidity: 'INVALID' });
  assert.equal(h.calls.login, 0); assert.equal(h.calls.reserve, 0);
});

test('missing, denied, unavailable and wrong-bound outcome never authorise replacement', async () => {
  for (const failure of ['missing', 'denied', 'unavailable', 'wrong']) {
    const h = harness();
    h.model.grant = { binding, kind: 'RECOVERY' };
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
    for (const secret of [credentials.password, credentials.email, access.accessToken, binding.admission.attemptId]) assert.equal(text.includes(secret), false);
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
  h.model.grant = { binding: preBinding, kind: 'ANONYMOUS' };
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
const historicalExample: Outcome = { attemptId: binding.admission.attemptId, attemptState: 'CANCELLED', session: null };
assert.equal('accessToken' in historicalExample, false);

test('current Auth account selects exact User profile facts; no resource/Admin authority is disclosed',async()=>{
  for(const kind of ['WORKER','PUBLISHER'] as const){
    const h=harness();h.model.seed();const account='11111111-1111-4111-8111-111111111111';let reads=0,checks=0;
    h.deps.auth.current=async()=>{checks++;return {status:'ACTIVE',audience:'marketplace',sessionId:access.sessionId,accountId:account};};
    h.deps.profileFacts={assertCurrent(){},async read(id,signal){assert.equal(id,account);assert.equal(signal.aborted,false);reads++;return {version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind,revision:7}]};}};
    const result=await createAuthHandlers(h.deps,origin).session(new Request(origin+'/api/v1/auth/session',{headers:{'x-role':'ADMIN','x-mfa':'true','x-account-id':'other'}}));
    assert.equal(result.status,200);assert.deepEqual(await result.json(),{code:'AUTHENTICATED',profileFacts:{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind,revision:7}]}});assert.equal(reads,1);assert.equal(checks,2);
  }
});
test('invalid profile facts and unavailable providers never turn session success into profile permission',async()=>{
  for(const fact of [{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'ADMIN',revision:1}]},{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[],mfa:true},{version:'wrong',profiles:[]}]){
    const h=harness();h.model.seed();h.deps.auth.current=async()=>({status:'ACTIVE',audience:'marketplace',sessionId:access.sessionId,accountId:'11111111-1111-4111-8111-111111111111'});
    h.deps.profileFacts={assertCurrent(){},async read(){return fact as never;}};assert.equal((await h.api.session(new Request(origin))).status,503);
  }
});
test('revocation or local disabling during profile lookup withholds all captured facts',async()=>{
  for(const failure of ['revoked','expired','disabled','account'] as const){const h=harness();h.model.seed();let checks=0;
    h.deps.auth.current=async()=>({status:++checks>1&&failure==='revoked'?'INVALID':'ACTIVE',audience:'marketplace',sessionId:access.sessionId,accountId:checks>1&&failure==='account'?'22222222-2222-4222-8222-222222222222':'11111111-1111-4111-8111-111111111111'});
    h.deps.profileFacts={assertCurrent(){},async read(){if(failure==='disabled')h.model.selection=null;if(failure==='expired')h.model.selection={...h.model.selection!,accessExpiresAt:now};return {version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:1}]};}};
    const result=await h.api.session(new Request(origin));assert.notEqual(result.status,200);assert.equal(Object.hasOwn(result,'profileFacts'),false);
  }
});

test('final profile-disclosure revocation withholds facts after successful Auth revalidation',async()=>{
 const h=harness();h.model.seed();let checks=0,current=true;
 h.deps.auth.current=async()=>{if(++checks>1)current=false;return {status:'ACTIVE',audience:'marketplace',sessionId:access.sessionId,accountId:'11111111-1111-4111-8111-111111111111'};};
 h.deps.profileFacts={assertCurrent(){if(!current)throw Error('Private grant failure');},async read(){return {version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:1}]};}};
 const result=await h.api.session(new Request(origin));assert.deepEqual(result,{status:503,code:'AUTH_UNAVAILABLE'});
});
