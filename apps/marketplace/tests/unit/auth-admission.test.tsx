import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthAdmissionView } from '../../components/auth-admission';
import { createAuthAdmissionClient as createClient, disabledAdmissionReadiness, type AdmissionOutcome, type AuthAdmissionClient, type AuthAdmissionTransport } from '../../lib/auth-admission/client';
import { AuthAdmissionController, browserAdmissionStore, type AdmissionLock, type AdmissionStore } from '../../lib/auth-admission/controller';

function memoryStore(): AdmissionStore {
  const records = new Map<string, AdmissionLock>();
  return { read: key => records.get(key) ?? null, write: (key, value) => { records.set(key, value); } };
}
function fixture(cancel: () => Promise<AdmissionOutcome>, reconcile: () => Promise<AdmissionOutcome> = async () => ({ kind: 'pending' }), store = memoryStore()) {
  const client: AuthAdmissionClient = { scope: 'opaque-browser-context', ready: true, cancel, reconcile };
  return { controller: new AuthAdmissionController(client.scope, client, store, () => 'local-fence'), client, store };
}
function transport(status: number, verify: AuthAdmissionTransport['verify'] = async () => 'cancelled'): AuthAdmissionTransport {
  return { cancel: async () => new Response(null, { status }), reconcile: async () => new Response(null, { status }), verify };
}
// Explicit synthetic activation only. No application runtime selects this gate.
const createAuthAdmissionClient = (scope: string, t: AuthAdmissionTransport, timeout = 15000) => createClient(scope, t, timeout, { uiEnabled: true, domainAttachmentReady: true });

test('default and partial readiness gates deny dispatch and replacement login', async () => {
  let calls = 0;
  const t = transport(200); t.cancel = async () => { calls++; return new Response(); };
  for (const readiness of [undefined, disabledAdmissionReadiness, { uiEnabled: true, domainAttachmentReady: false }, { uiEnabled: false, domainAttachmentReady: true }]) {
    const client = createClient('scope', t, 20, readiness);
    assert.equal(client.ready, false); assert.deepEqual(await client.cancel(), { kind: 'pending' });
    const c = new AuthAdmissionController(client.scope, client, memoryStore());
    c.open(); await c.confirm(); await c.startReplacementLogin(async () => { calls++; });
    assert.equal(c.snapshot().phase, 'unavailable');
  }
  assert.equal(calls, 0); assert.equal(disabledAdmissionReadiness.domainAttachmentReady, false);
});

test('confirmation is required; dismiss does not send; confirmed success locks terminal state', async () => {
  let calls = 0;
  const { controller: c } = fixture(async () => { calls++; return { kind: 'cancelled' }; });
  await c.confirm(); assert.equal(calls, 0);
  c.open(); c.dismiss(); assert.equal(c.snapshot().phase, 'ready'); assert.equal(calls, 0);
  c.open(); await c.confirm(); c.open(); await c.confirm();
  assert.equal(c.snapshot().phase, 'cancelled'); assert.equal(calls, 1);
});

for (const status of [401, 403, 503, 404, 500]) {
  test(`HTTP ${status} preserves the original lock and prohibits another cancel`, async () => {
    let posts = 0;
    const t = transport(status, async () => { throw Error('Must not verify non-200'); });
    t.cancel = async () => { posts++; return new Response('{"code":"AUTH_UNAVAILABLE"}', { status }); };
    const client = createAuthAdmissionClient('opaque-browser-context', t);
    const store = memoryStore();
    const c = new AuthAdmissionController(client.scope, client, store);
    c.open(); await c.confirm();
    assert.equal(c.snapshot().phase, status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'pending');
    c.open(); await c.confirm(); await c.reconcile();
    assert.equal(posts, 1); assert.equal(store.read(client.scope)?.phase, 'pending');
    assert.notEqual(c.snapshot().phase, 'ready');
  });
}

test('a bare 200 or Auth-only verdict cannot prove BFF recovery or replacement readiness', async () => {
  const t = transport(200, async response => { const body = await response.json(); return body.admissionCancellation === 'confirmed' ? 'cancelled' : 'pending'; });
  t.cancel = async () => Response.json({ status: 'AUTH_ADMISSION_CANCELLED' });
  assert.deepEqual(await createAuthAdmissionClient('scope', t).cancel(), { kind: 'pending' });
  assert.deepEqual(await createAuthAdmissionClient('scope', transport(200, async () => 'cancelled')).cancel(), { kind: 'cancelled' });
  assert.deepEqual(await createAuthAdmissionClient('scope', transport(200, async () => 'replacement-ready')).cancel(), { kind: 'pending' });
});

test('only verified settled reconciliation can unlock; never replays cancellation', async () => {
  let posts = 0, reads = 0;
  const { controller: c, store, client } = fixture(async () => { posts++; return { kind: 'pending' }; }, async () => { reads++; return { kind: reads === 1 ? 'pending' : 'replacement-ready' }; });
  c.open(); await c.confirm(); await c.reconcile();
  assert.equal(c.snapshot().phase, 'pending');
  await c.reconcile(); assert.equal(c.snapshot().phase, 'replacement-ready');
  assert.equal(store.read(client.scope)?.phase, 'cancelled'); assert.equal(posts, 1); assert.equal(reads, 2);
  const remount = new AuthAdmissionController(client.scope, client, store);
  assert.equal(remount.snapshot().phase, 'cancelled'); // readiness must be rechecked
});

test('reconciliation can confirm cancellation and never enables a new cancel', async () => {
  const { controller: c } = fixture(async () => ({ kind: 'pending' }), async () => ({ kind: 'cancelled' }));
  c.open(); await c.confirm(); await c.reconcile();
  assert.equal(c.snapshot().phase, 'cancelled'); c.open(); assert.equal(c.snapshot().phase, 'cancelled');
});

test('network rejection and malformed success remain pending', async () => {
  for (const t of [
    { ...transport(200), cancel: async () => { throw Error('network unavailable'); } },
    transport(200, async () => { throw Error('malformed response'); }),
  ]) assert.deepEqual(await createAuthAdmissionClient('scope', t).cancel(), { kind: 'pending' });
});

for (const stage of ['transport', 'verification']) {
  test(`timeout during ${stage} aborts and locks, including late success`, async () => {
    let signal: AbortSignal | undefined;
    let finishTransport!: (value: Response) => void;
    let finishVerification!: (value: 'cancelled') => void;
    const waitingTransport = new Promise<Response>(resolve => { finishTransport = resolve; });
    const waitingVerification = new Promise<'cancelled'>(resolve => { finishVerification = resolve; });
    const t = transport(200);
    if (stage === 'transport') t.cancel = async s => { signal = s; return waitingTransport; };
    else t.verify = async (_response, _action, s) => { signal = s; return waitingVerification; };
    const client = createAuthAdmissionClient('opaque-browser-context', t, 10);
    const store = memoryStore(); const c = new AuthAdmissionController(client.scope, client, store);
    c.open(); await c.confirm(); assert.equal(c.snapshot().phase, 'pending'); assert.equal(signal?.aborted, true);
    finishTransport(new Response()); finishVerification('cancelled');
    await Promise.resolve(); await Promise.resolve();
    assert.equal(c.snapshot().phase, 'pending');
  });
}

test('duplicate clicks, remount and another mounted control cannot repeat dispatch', async () => {
  let finish!: (outcome: AdmissionOutcome) => void, calls = 0;
  const { controller: c, client, store } = fixture(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const second = new AuthAdmissionController(client.scope, client, store); second.open();
  c.open(); const pending = c.confirm(); await c.confirm();
  assert.equal(store.read(client.scope)?.phase, 'pending');
  await second.confirm(); assert.equal(second.snapshot().phase, 'pending');
  const remounted = new AuthAdmissionController(client.scope, client, store);
  assert.equal(remounted.snapshot().phase, 'pending'); remounted.open(); await remounted.confirm();
  assert.equal(calls, 1); finish({ kind: 'pending' }); await pending;
});

test('browser tracking survives a new store instance, isolates scopes and rejects corrupt records', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const records = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => { records.set(key, value); },
    removeItem: (key: string) => { records.delete(key); },
  } } });
  try {
    browserAdmissionStore().write('context/one', { nonce: 'local-only', phase: 'pending' });
    const restored = browserAdmissionStore();
    assert.equal(restored.read('context/one')?.phase, 'pending'); assert.equal(restored.read('context/two'), null);
    const key = [...records.keys()][0];
    for (const corrupt of ['{', 'null', '{"nonce":"x","phase":"replacement-ready"}']) {
      records.set(key, corrupt); assert.throws(() => restored.read('context/one'));
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('stale reconciliation cannot clear a different local attempt', async () => {
  let finish!: (outcome: AdmissionOutcome) => void;
  const { controller: c, store, client } = fixture(async () => ({ kind: 'pending' }), () => new Promise(resolve => { finish = resolve; }));
  c.open(); await c.confirm(); const pending = c.reconcile();
  store.write(client.scope, { nonce: 'different-attempt', phase: 'pending' });
  finish({ kind: 'replacement-ready' }); await pending;
  assert.equal(store.read(client.scope)?.nonce, 'different-attempt'); assert.equal(c.snapshot().phase, 'pending');
});

test('a delayed recovery response cannot reopen another control\'s terminal confirmation', async () => {
  let finish!: (outcome: AdmissionOutcome) => void;
  const { controller: c, store, client } = fixture(async () => ({ kind: 'pending' }), () => new Promise(resolve => { finish = resolve; }));
  c.open(); await c.confirm(); const recovery = c.reconcile();
  const original = store.read(client.scope)!;
  store.write(client.scope, { ...original, phase: 'cancelled' });
  finish({ kind: 'pending' }); await recovery;
  assert.equal(c.snapshot().phase, 'cancelled'); assert.equal(store.read(client.scope)?.phase, 'cancelled');
});

test('missing adapter, scope mismatch and storage failure fail closed', async () => {
  let calls = 0;
  const { client } = fixture(async () => { calls++; return { kind: 'cancelled' }; });
  const broken: AdmissionStore = { read: () => { throw Error('unavailable'); }, write: () => { throw Error('unavailable'); } };
  for (const c of [new AuthAdmissionController(client.scope, undefined, memoryStore()), new AuthAdmissionController('different-context', client, memoryStore()), new AuthAdmissionController(client.scope, client, broken)]) {
    c.open(); await c.confirm(); assert.equal(c.snapshot().phase, 'unavailable');
  }
  const store = memoryStore(); store.write = () => { throw Error('quota exceeded'); };
  const c = new AuthAdmissionController(client.scope, client, store); c.open(); await c.confirm();
  assert.equal(c.snapshot().phase, 'unavailable'); assert.equal(calls, 0);
});

test('component renders confirmation, pending lockout, auth messages and verified success', () => {
  const noop = () => {};
  const render = (phase: Parameters<typeof AuthAdmissionView>[0]['state']['phase']) => renderToStaticMarkup(<AuthAdmissionView state={{ phase }} onOpen={noop} onDismiss={noop} onConfirm={noop} onReconcile={noop} onReplacementLogin={noop} />);
  assert.match(render('confirming'), /role="alertdialog"/); assert.match(render('confirming'), /Go back/); assert.match(render('confirming'), /Confirm cancellation/);
  for (const phase of ['pending', 'checking', 'unauthorized', 'forbidden', 'cancelled', 'handed-off'] as const) {
    const html = render(phase); assert.match(html, /Session verification pending/); assert.match(html, /disabled="">Cancel pending sign-in/); assert.match(html, /disabled="">Start a new sign-in/);
  }
  assert.match(render('unauthorized'), /role="alert">Your session/);
  assert.match(render('forbidden'), /role="alert">You do not have permission/);
  assert.match(render('cancelled'), /Admission cancellation confirmed/);
  assert.match(render('replacement-ready'), /Session verification resolved/);
  assert.doesNotMatch(render('replacement-ready'), /disabled="">Start a new sign-in/);
});

test('replacement login is explicit, one-shot and remains quarantined after an uncertain handoff', async () => {
  let logins = 0;
  const { controller: c, client, store } = fixture(async () => ({ kind: 'cancelled' }), async () => ({ kind: 'replacement-ready' }));
  const handoff = async () => { logins++; throw Error('lost response'); };
  await c.startReplacementLogin(handoff); assert.equal(logins, 0);
  c.open(); await c.confirm(); await c.startReplacementLogin(handoff); assert.equal(logins, 0);
  await c.reconcile(); assert.equal(logins, 0); assert.equal(c.snapshot().phase, 'replacement-ready');
  await c.startReplacementLogin(handoff); await c.startReplacementLogin(handoff);
  assert.equal(logins, 1); assert.equal(c.snapshot().phase, 'handed-off');
  const remount = new AuthAdmissionController(client.scope, client, store);
  await remount.startReplacementLogin(handoff); await remount.reconcile();
  assert.equal(logins, 1); assert.equal(remount.snapshot().phase, 'handed-off');
});

test('two ready controls cannot hand off replacement login twice', async () => {
  let logins = 0;
  const { controller: a, client, store } = fixture(async () => ({ kind: 'cancelled' }), async () => ({ kind: 'replacement-ready' }));
  a.open(); await a.confirm();
  const b = new AuthAdmissionController(client.scope, client, store);
  await a.reconcile(); await b.reconcile();
  await Promise.all([a.startReplacementLogin(async () => { logins++; }), b.startReplacementLogin(async () => { logins++; })]);
  assert.equal(logins, 1); assert.equal(store.read(client.scope)?.phase, 'handed-off');
});

test('current recovery denial is visible without erasing confirmed cancellation', async () => {
  const { controller: c, client, store } = fixture(async () => ({ kind: 'cancelled' }), async () => ({ kind: 'unauthorized' }));
  c.open(); await c.confirm(); await c.reconcile();
  assert.equal(c.snapshot().phase, 'unauthorized'); assert.equal(store.read(client.scope)?.phase, 'cancelled');
  let calls = 0; await c.startReplacementLogin(async () => { calls++; }); assert.equal(calls, 0);
});
