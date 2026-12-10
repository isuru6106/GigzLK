import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthAdmissionView } from '../../components/auth-admission';
import { bootstrapAdmissionContext, createAuthAdmissionClient, disabledAdmissionReadiness, type AdmissionBrowserOptions, type AdmissionOutcome, type AuthAdmissionClient } from '../../lib/auth-admission/client';
import { admissionEndpoints, type AdmissionBootstrap } from '../../lib/auth-admission/bff-contract';
import { AuthAdmissionController, browserAdmissionStore, type AdmissionLock, type AdmissionStore, type AdmissionState } from '../../lib/auth-admission/controller';

const S = 'a'.repeat(32), N = 'b'.repeat(32), OTHER = 'z'.repeat(32), R = 'r'.repeat(32), NOW = Date.now();
const context: AdmissionBootstrap = { code: 'ADMISSION_CONTEXT', scope: S, previousScope: null, csrfToken: 'synthetic-csrf-in-memory' };
const complete = { code: 'ADMISSION_RECOVERY_COMPLETE', scope: S, authCancellation: 'CONFIRMED', bffDisabling: 'CONFIRMED', bffRecovery: 'COMPLETE', replacement: 'NOT_AUTHORIZED' };
const proof = { readinessId: R, expiresAt: new Date(NOW + 60000).toISOString() };
const ready = { code: 'REPLACEMENT_SIGN_IN_READY', scope: S, authCancellation: 'CONFIRMED', bffDisabling: 'CONFIRMED', bffRecovery: 'COMPLETE', ...proof };
const handed = { code: 'REPLACEMENT_CONTEXT', scope: S, nextScope: N, quarantine: 'PENDING' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const syntheticGate = { uiEnabled: true, domainAttachmentReady: true }; // Never used by normal runtime.
function storage() {
  const records = new Map<string, AdmissionLock>();
  const store: AdmissionStore = { read: scope => records.get(scope) ?? null, write: (scope, lock) => { records.set(scope, lock); } };
  return { store, records };
}
type Call = { path: string; init: RequestInit };
function fixture(route: (path: string, init: RequestInit) => Response | Promise<Response> = path => json(path === admissionEndpoints.bootstrap ? context : complete), options: AdmissionBrowserOptions = {}) {
  const calls: Call[] = [];
  const fetcher: typeof fetch = async (input, init) => { calls.push({ path: String(input), init: init! }); return route(String(input), init!); };
  const client = createAuthAdmissionClient(context, { readiness: syntheticGate, now: () => NOW, fetcher, ...options });
  const { store, records } = storage(); let nonce = 0;
  const c = new AuthAdmissionController(S, client, store, () => 'local-' + ++nonce, options.now ?? (() => NOW));
  return { client, c, store, records, calls };
}
const cancel = async (c: AuthAdmissionController) => { c.open(); await c.confirm(); };

test('default/partial readiness denies bootstrap, cancellation, reconciliation and replacement', async () => {
  let calls = 0; const fetcher: typeof fetch = async () => { calls++; return json(complete); };
  for (const readiness of [undefined, disabledAdmissionReadiness, { uiEnabled: true, domainAttachmentReady: false }, { uiEnabled: false, domainAttachmentReady: true }]) {
    const options = { readiness, fetcher }, client = createAuthAdmissionClient(context, options);
    assert.equal(client.ready, false);
    for (const result of [await bootstrapAdmissionContext(options), await client.cancel(), await client.reconcile(), await client.bootstrap(), await client.replace(proof)]) assert.equal(result.kind, 'pending');
    const { store } = storage(); const c = new AuthAdmissionController(S, client, store);
    await cancel(c); assert.equal(c.snapshot().phase, 'unavailable');
  }
  assert.equal(calls, 0); assert.equal(disabledAdmissionReadiness.domainAttachmentReady, false);
});

test('GET bootstrap resolves only existing custody, returns immutable opaque context and no mutation', async () => {
  const { calls } = fixture();
  const fetcher: typeof fetch = async (path, init) => { calls.push({ path: String(path), init: init! }); return json(context); };
  const result = await bootstrapAdmissionContext({ readiness: syntheticGate, fetcher });
  assert.equal(result.kind, 'context'); if (result.kind === 'context') assert.ok(Object.isFrozen(result.context));
  assert.equal(calls[0].path, admissionEndpoints.bootstrap); assert.equal(calls[0].init.method, 'GET'); assert.equal(calls[0].init.body, undefined);
  assert.equal(new Headers(calls[0].init.headers).has('X-CSRF-Token'), false);
});

test('cancel and reconcile are separate exact POSTs; credentials/CSRF stay out of JSON and storage', async () => {
  const { client, calls, records } = fixture(); await client.cancel(); await client.reconcile();
  assert.deepEqual(calls.map(call => call.path), [admissionEndpoints.cancel, admissionEndpoints.reconcile]);
  for (const { init } of calls) {
    assert.equal(init.method, 'POST'); assert.equal(init.mode, 'same-origin'); assert.equal(init.credentials, 'same-origin'); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store');
    assert.deepEqual(JSON.parse(init.body as string), { scope: S });
    assert.equal(new Headers(init.headers).get('X-CSRF-Token'), context.csrfToken);
  }
  assert.equal(records.size, 0);
});

test('confirmation/dismissal send nothing; confirmation submits once and never unlocks replacement', async () => {
  const { c, calls, store } = fixture();
  await c.confirm(); c.open(); c.dismiss(); assert.equal(calls.length, 0);
  await cancel(c); await cancel(c); assert.equal(calls.length, 1); assert.equal(c.snapshot().phase, 'cancelled');
  assert.equal(store.read(S)?.phase, 'cancelled'); await c.handoffReplacement(async () => assert.fail('No readiness'));
});

for (const [status, body, phase] of [[401, { code: 'SESSION_INVALID' }, 'unauthorized'], [403, { code: 'FORBIDDEN' }, 'forbidden'],
  [503, { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING' }, 'pending'], [503, { code: 'AUTH_UNAVAILABLE' }, 'pending'],
  [404, { code: 'NOT_FOUND' }, 'pending'], [400, { code: 'INVALID_REQUEST' }, 'pending']] as const) {
  test(`HTTP ${status}/${body.code}/${'recovery' in body ? body.recovery : 'bare'} keeps duplicate cancellation and replacement locked`, async () => {
    const { c, calls, store } = fixture(() => json(body, status));
    await cancel(c); assert.equal(c.snapshot().phase, phase);
    await cancel(c); await c.handoffReplacement(async () => assert.fail('Denied replacement'));
    assert.equal(calls.length, 1); assert.equal(store.read(S)?.phase, 'pending');
  });
}

test('status/body mismatches and undisclosable recovery never clear quarantine', async () => {
  for (const [status, body] of [[401, { code: 'FORBIDDEN' }], [403, { code: 'SESSION_INVALID' }], [401, { code: 'SESSION_INVALID', extra: true }], [200, { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING' }]] as const) {
    const { client } = fixture(() => json(body, status)); assert.equal((await client.cancel()).kind, 'pending');
  }
});

test('200 requires every exact combined-completion field and original scope; JOB_CLOSED/Auth-only/bare success fail closed', async () => {
  const malformed: unknown[] = [{}, { code: 'JOB_CLOSED' }, { status: 'AUTH_ADMISSION_CANCELLED' }, { code: 'LOGOUT_COMPLETE' }, { ...complete, scope: OTHER }, { ...complete, extra: true }];
  for (const key of Object.keys(complete)) { const body: Record<string, unknown> = { ...complete }; delete body[key]; malformed.push(body); }
  for (const body of malformed) assert.equal((await fixture(() => json(body)).client.cancel()).kind, 'pending');
  assert.equal((await fixture().client.cancel()).kind, 'cancelled');
});

test('strict JSON/no-store validation rejects duplicate/extra fields, invalid UTF-8, oversized body, bad media and redirects', async () => {
  const raw = JSON.stringify(complete);
  const responses = [
    () => new Response(raw.replace('"scope":', '"scope":"' + S + '","scope":'), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }),
    () => new Response(new Uint8Array([0xff]), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }),
    () => new Response(' '.repeat(4097), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }),
    () => Response.json(complete), () => new Response(raw, { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } }),
    () => { const r = json(complete); Object.defineProperty(r, 'redirected', { value: true }); return r; },
  ];
  for (const response of responses) assert.equal((await fixture(response).client.cancel()).kind, 'pending');
});

for (const stage of ['network', 'body']) test(`${stage} timeout aborts and late completion never clears the lock`, async () => {
  let signal: AbortSignal | undefined, finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const { c, calls, store } = fixture(async (_path, init) => {
    signal = init.signal!;
    if (stage === 'network') { await waiting; return json(complete); }
    return new Response(new ReadableStream<Uint8Array>({ async start(stream) { await waiting; try { stream.enqueue(new TextEncoder().encode(JSON.stringify(complete))); stream.close(); } catch { /* cancelled reader */ } } }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }, { timeoutMs: 15 });
  await cancel(c); assert.equal(c.snapshot().phase, 'pending'); assert.equal(signal?.aborted, true);
  await cancel(c); finish(); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(c.snapshot().phase, 'pending'); assert.equal(calls.length, 1); assert.equal(store.read(S)?.phase, 'pending');
});

test('network rejection locks without retry and duplicate mounted controls/remount cannot dispatch', async () => {
  const { c, client, store, calls } = fixture(() => { throw Error('network down'); });
  const second = new AuthAdmissionController(S, client, store); second.open();
  await cancel(c); await second.confirm();
  const reloaded = new AuthAdmissionController(S, client, store); await cancel(reloaded);
  assert.equal(calls.length, 1); assert.equal(reloaded.snapshot().phase, 'pending');
});

test('readiness is reconciliation-only and expiry is checked again before replacement POST', async () => {
  let clock = NOW;
  const { c, client, calls, store } = fixture(() => json(ready), { now: () => clock });
  assert.equal((await client.cancel()).kind, 'pending');
  await cancel(c); await c.reconcile(); assert.equal(c.snapshot().phase, 'replacement-ready');
  const reloaded = new AuthAdmissionController(S, client, store); assert.equal(reloaded.snapshot().phase, 'cancelled');
  clock = Date.parse(proof.expiresAt); await c.handoffReplacement(async () => assert.fail('Expired readiness'));
  assert.equal(c.snapshot().phase, 'cancelled'); assert.ok(calls.every(call => call.path !== admissionEndpoints.replacement));
  assert.equal((await client.replace(proof)).kind, 'pending');
});

test('expired, malformed and missing readiness metadata cannot enable replacement', async () => {
  for (const body of [{ ...ready, expiresAt: new Date(NOW).toISOString() }, { ...ready, readinessId: '' }, { ...ready, expiresAt: 'not-a-date' }, { ...ready, extra: true }]) {
    const { c } = fixture(path => json(path === admissionEndpoints.cancel ? complete : body));
    await cancel(c); await c.reconcile(); assert.notEqual(c.snapshot().phase, 'replacement-ready');
  }
});

test('explicit handoff sends exact readiness selector and persists next quarantine BEFORE parent callback', async () => {
  const { c, calls, store } = fixture(path => json(path === admissionEndpoints.reconcile ? ready : path === admissionEndpoints.replacement ? handed : complete));
  await cancel(c); await c.reconcile(); let callbacks = 0;
  await c.handoffReplacement(async value => {
    callbacks++; assert.deepEqual(value, { scope: N, previousScope: S });
    assert.equal(store.read(S)?.phase, 'handed-off'); assert.equal(store.read(N)?.phase, 'pending');
  });
  await c.handoffReplacement(async () => assert.fail('Repeated handoff'));
  assert.equal(callbacks, 1); assert.equal(c.snapshot().phase, 'handed-off');
  assert.deepEqual(JSON.parse(calls.find(call => call.path === admissionEndpoints.replacement)!.init.body as string), { scope: S, readinessId: R });
});

test('lost handoff ACK recovers persisted previousScope through GET, never repeats POST or logs in', async () => {
  const { c, client, calls, store } = fixture(path => {
    if (path === admissionEndpoints.reconcile) return json(ready);
    if (path === admissionEndpoints.replacement) throw Error('lost ACK');
    if (path === admissionEndpoints.bootstrap) return json({ ...context, scope: N, previousScope: S });
    return json(complete);
  });
  await cancel(c); await c.reconcile(); await c.handoffReplacement(async () => assert.fail('No confirmed handoff'));
  const reload = new AuthAdmissionController(S, client, store); let callbacks = 0;
  await reload.recoverContext(async value => { callbacks++; assert.equal(value.scope, N); assert.equal(store.read(N)?.phase, 'pending'); });
  await reload.handoffReplacement(async () => assert.fail('No second handoff'));
  assert.equal(callbacks, 1); assert.equal(calls.filter(call => call.path === admissionEndpoints.replacement).length, 1);
  assert.equal(calls.at(-1)?.init.method, 'GET'); assert.equal((await client.cancel()).kind, 'pending');
});

test('cold bootstrap of a next context starts quarantined even without same-tab storage', async () => {
  let requests = 0;
  const client = createAuthAdmissionClient({ ...context, scope: N, previousScope: S }, { readiness: syntheticGate,
    fetcher: async () => { requests++; return json(complete); } });
  const { store } = storage(); const c = new AuthAdmissionController(N, client, store);
  assert.equal(c.snapshot().phase, 'pending'); assert.equal(store.read(N)?.phase, 'pending');
  await cancel(c); await c.handoffReplacement(async () => assert.fail('Bootstrap is not authority'));
  assert.equal(requests, 0);
});

test('two ready controls share a one-shot handoff and callback failure cannot unlock or repeat it', async () => {
  const { c, client, calls, store } = fixture(path => json(path === admissionEndpoints.reconcile ? ready : path === admissionEndpoints.replacement ? handed : complete));
  await cancel(c); const second = new AuthAdmissionController(S, client, store);
  await c.reconcile(); await second.reconcile(); let callbacks = 0;
  const notify = async () => { callbacks++; throw Error('parent view unavailable'); };
  await Promise.all([c.handoffReplacement(notify), second.handoffReplacement(notify)]);
  await c.handoffReplacement(notify);
  assert.equal(callbacks, 1); assert.equal(calls.filter(call => call.path === admissionEndpoints.replacement).length, 1);
  assert.equal(store.read(N)?.phase, 'pending'); assert.equal(store.read(S)?.phase, 'handed-off');
});

test('failure to persist the next quarantine prevents the parent handoff', async () => {
  const { c, store } = fixture(path => json(path === admissionEndpoints.reconcile ? ready : path === admissionEndpoints.replacement ? handed : complete));
  await cancel(c); await c.reconcile(); const write = store.write;
  store.write = (scope, value) => { if (scope === N) throw Error('quota'); write(scope, value); };
  await c.handoffReplacement(async () => assert.fail('Quarantine must precede callback'));
  assert.equal(c.snapshot().phase, 'handed-off'); assert.equal(store.read(S)?.phase, 'handed-off');
});

test('bootstrap rejects malformed selectors/token/extra fields and denials remain distinct', async () => {
  for (const body of [{ ...context, scope: '' }, { ...context, previousScope: S }, { ...context, csrfToken: '' }, { ...context, csrfToken: 'bad\r\nheader' }, { ...context, extra: true }]) {
    const result = await bootstrapAdmissionContext({ readiness: syntheticGate, fetcher: async () => json(body) }); assert.equal(result.kind, 'pending');
  }
  for (const [status, body, kind] of [[401, { code: 'SESSION_INVALID' }, 'unauthorized'], [403, { code: 'FORBIDDEN' }, 'forbidden'], [503, { code: 'AUTH_UNAVAILABLE' }, 'pending']] as const) {
    assert.equal((await bootstrapAdmissionContext({ readiness: syntheticGate, fetcher: async () => json(body, status) })).kind, kind);
  }
});

test('unrelated bootstrap, missing settlement and cross-tab-like input cannot transfer authority', async () => {
  for (const body of [{ ...context, scope: OTHER }, { ...context, scope: OTHER, previousScope: N }, { ...context, scope: N, previousScope: S, extra: 'success' }]) {
    const { c, client, store } = fixture(path => json(path === admissionEndpoints.bootstrap ? body : { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING' }, path === admissionEndpoints.bootstrap ? 200 : 503));
    await cancel(c); assert.equal((await client.bootstrap()).kind, 'pending');
    await c.recoverContext(async () => assert.fail('Unrelated context')); assert.equal(store.read(S)?.phase, 'pending');
  }
});

test('invalid handoff scope/fields never notify the parent or release old ownership', async () => {
  for (const body of [{ ...handed, scope: OTHER }, { ...handed, nextScope: S }, { ...handed, quarantine: 'COMPLETE' }, { ...handed, extra: true }]) {
    const { c, store } = fixture(path => json(path === admissionEndpoints.reconcile ? ready : path === admissionEndpoints.replacement ? body : complete));
    await cancel(c); await c.reconcile(); await c.handoffReplacement(async () => assert.fail('Unconfirmed next context'));
    assert.equal(store.read(S)?.phase, 'handed-off'); assert.equal(store.read(N), null);
  }
});

test('storage failure, changed scope and stale callbacks fail closed', async () => {
  const { client } = fixture();
  const broken: AdmissionStore = { read: () => { throw Error('storage blocked'); }, write: () => { throw Error('quota'); } };
  for (const c of [new AuthAdmissionController(S, client, broken), new AuthAdmissionController(OTHER, client, storage().store), new AuthAdmissionController(S, undefined, storage().store)]) {
    await cancel(c); assert.equal(c.snapshot().phase, 'unavailable');
  }
  let finish!: (result: AdmissionOutcome) => void;
  const { store } = storage();
  const synthetic: AuthAdmissionClient = { ...client, cancel: () => new Promise(resolve => { finish = resolve; }) };
  const c = new AuthAdmissionController(S, synthetic, store); c.open(); const pending = c.confirm();
  store.write(S, { nonce: 'another-control', phase: 'pending' }); finish({ kind: 'cancelled' }); await pending;
  assert.equal(store.read(S)?.nonce, 'another-control'); assert.equal(c.snapshot().phase, 'pending');
});

test('browser storage persists only UI tracking and rejects corrupt/forged readiness records', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window'), records = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: {
    getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => { records.set(key, value); },
  } } });
  try {
    browserAdmissionStore().write(S, { nonce: 'local-fence', phase: 'pending' });
    assert.equal(browserAdmissionStore().read(S)?.phase, 'pending'); assert.equal(browserAdmissionStore().read(N), null);
    assert.doesNotMatch([...records.values()].join(), /csrf|readinessId|expiresAt/);
    const key = [...records.keys()][0];
    for (const corrupt of ['{', 'null', '{"nonce":"x","phase":"replacement-ready"}']) { records.set(key, corrupt); assert.throws(() => browserAdmissionStore().read(S)); }
  } finally { if (original) Object.defineProperty(globalThis, 'window', original); else Reflect.deleteProperty(globalThis, 'window'); }
});

test('component renders confirmation, access errors, pending lockout and expiring readiness without login success', () => {
  const noop = () => {};
  const render = (state: AdmissionState) => renderToStaticMarkup(<AuthAdmissionView state={state} onOpen={noop} onDismiss={noop} onConfirm={noop} onReconcile={noop} onReplacementContext={noop} onRecoverContext={noop} />);
  assert.match(render({ phase: 'confirming' }), /role="alertdialog"/);
  for (const phase of ['pending', 'checking', 'bootstrapping', 'cancelled', 'handing-off', 'handed-off', 'unauthorized', 'forbidden'] as const) {
    const html = render({ phase }); assert.match(html, /Session verification pending/); assert.match(html, /disabled="">Prepare a new sign-in/);
  }
  assert.match(render({ phase: 'unauthorized' }), /role="alert">Your session/);
  assert.match(render({ phase: 'forbidden' }), /role="alert">You do not have permission/);
  assert.match(render({ phase: 'replacement-ready', expiresAt: 'invalid' }), /disabled="">Prepare a new sign-in/);
  assert.doesNotMatch(render({ phase: 'replacement-ready', expiresAt: proof.expiresAt }), /disabled="">Prepare a new sign-in/);
});
