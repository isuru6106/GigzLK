import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createInternalClients } from '../../../../packages/bff/internal-http.ts';
import { createServiceBff, type BffAuthority } from '../../../../packages/bff/http.ts';
import { strictJson, requestSpec, project, WireError, type Inputs, type Operation } from '../../../../packages/bff/service-contracts.ts';
import { createBrowserServices } from '../../../../packages/bff/browser.ts';
import { createAuthCurrentAdapter } from './session-check-client.ts';
import { binding } from './test-model.ts';
import { serviceBff as denied, domainAttachmentReady } from '../upstreams/runtime.ts';
const id = randomUUID(), stamp = new Date().toISOString();
const job = { id, publisherId: randomUUID(), title: 'Actual HTTP fixture', description: 'Fixture', budgetMinor: 100, revision: 1, state: 'OPEN', publishedAt: stamp, accessToken: 'never-disclose' };
const payment = { paymentId: id, assignmentId: randomUUID(), grossMinor: '1000', currency: 'LKR', fundedAt: stamp, approvedAt: null, releasedAt: null, holdActive: false, version: 1 };
const message = { sequence: '1', sender_id: randomUUID(), body: 'Hello', created_at: stamp };
const fixtures: [Operation, Inputs[Operation], unknown, string][] = [
  ['auth.check', { accessToken: 'server-access-token' }, { status: 'ACTIVE', audience: 'marketplace', sessionId: id }, '/internal/v1/auth/session/check'],
  ['jobs.list', { q: 'Fixture', limit: 10 }, { items: [job], nextCursor: null }, '/internal/v1/marketplace/jobs?q=Fixture&limit=10'],
  ['jobs.read', { id }, job, '/internal/v1/marketplace/jobs/' + id],
  ['jobs.publish', { requestId: randomUUID(), title: 'Fixture', description: 'Fixture', budgetMinor: 100 }, job, '/internal/v1/marketplace/jobs'],
  ['jobs.apply', { id, message: 'Apply' }, { id: randomUUID(), jobId: id, state: 'SUBMITTED', revision: 1, private: 'no' }, '/internal/v1/marketplace/jobs/' + id + '/applications'],
  ['contracts.assignment', { id }, { assignmentId: id, contractId: randomUUID(), state: 'CONTRACT_ACCEPTED', revision: 1, acceptedContractRevision: 1, private: 'no' }, '/internal/v1/contracts/assignments/' + id],
  ['payments.read', { id }, payment, '/api/v1/payments/' + id],
  ['payments.approve', { id, idempotencyKey: 'same-original-operation' }, payment, '/api/v1/payments/' + id + '/approve'],
  ['chat.open', { assignmentId: id }, { conversationId: id }, '/internal/v1/chat/conversations'],
  ['chat.history', { id, after: '1' }, [message], '/internal/v1/chat/conversations/' + id + '/messages?after=1'],
  ['chat.send', { id, requestId: randomUUID(), text: 'Hello' }, message, '/internal/v1/chat/conversations/' + id + '/messages'],
];
async function upstream(run: RequestListener) {
  const server = createServer(run); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  return { origin, close: () => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()); }) };
}
const budget = () => ({ signal: new AbortController().signal, remainingMs: () => 1000, assertCurrent() {} });
const config = (origin: string) => ({ origin, timeoutMs: 1000, maxInFlight: 2, failureThreshold: 2, cooldownMs: 1000, allowDisposableLoopback: true });
const credentials = { authorization: 'Bearer server-owned' };
for (const [operation, input, result, path] of fixtures) test(`typed upstream ${operation} uses the canonical route and projects browser-safe fields`, async () => {
  let calls = 0;
  const fixture = await upstream((req, res) => {
    calls++; assert.equal(req.url, path); assert.equal(req.headers.authorization, credentials.authorization); assert.equal(req.headers.cookie, undefined);
    assert.equal(req.method, requestSpec(operation, input).method); if (operation === 'payments.approve') assert.equal(req.headers['idempotency-key'], 'same-original-operation');
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(result));
  });
  try { const c = config(fixture.origin), clients = createInternalClients({ auth: c, marketplace: c, contracts: c, payments: c, chat: c });
    const value = await clients.call(operation, input, budget(), credentials); assert.ok(!JSON.stringify(value).includes('never-disclose')); assert.ok(!JSON.stringify(value).includes('publisherId')); assert.equal(calls, 1);
  } finally { await fixture.close(); }
});
for (const fault of ['redirect', '500', '401', '403', 'empty403', 'service401', 'duplicate', 'malformed', 'oversized', 'disconnect', 'timeout']) test(`upstream ${fault} fails safely without retry or stale fallback`, async () => {
  let calls = 0; const fixture = await upstream((req, res) => {
    calls++; res.setHeader('content-type', 'application/json');
    if (fault === 'redirect') { res.statusCode = 302; res.setHeader('location', 'https://untrusted.invalid'); res.end(); }
    else if (fault === 'empty403') { res.statusCode = 403; res.end(); }
    else if (['500', '401', '403', 'service401'].includes(fault)) { res.statusCode = fault === 'service401' ? 401 : Number(fault); res.end(JSON.stringify({ code: fault === '401' ? 'SESSION_INVALID' : fault === 'service401' ? 'SERVICE_AUTH_INVALID' : 'FORBIDDEN', private: 'secret' })); }
    else if (fault === 'disconnect') req.socket.destroy(); else if (fault === 'timeout') return;
    else res.end(fault === 'duplicate' ? '{"items":[],"items":[],"nextCursor":null}' : fault === 'malformed' ? '{' : ' '.repeat(131073));
  });
  try { const clients = createInternalClients({ marketplace: { ...config(fixture.origin), timeoutMs: fault === 'timeout' ? 25 : 1000 } });
    await assert.rejects(clients.call('jobs.list', {}, budget(), credentials), (e: unknown) => e instanceof WireError && e.status === (fault === '401' ? 401 : fault === '403' || fault === 'empty403' ? 403 : 503)); assert.equal(calls, 1);
  } finally { await fixture.close(); }
});
test('per-service circuit rejects new calls after failures without replaying writes', async () => {
  let calls = 0; const f = await upstream((_req, res) => { calls++; res.statusCode = 503; res.end(); });
  try { const c = createInternalClients({ marketplace: config(f.origin) }); for (let i = 0; i < 3; i++) await assert.rejects(c.call('jobs.list', {}, budget(), credentials)); assert.equal(calls, 2); assert.equal(c.inventory()[0].inFlight, 0); }
  finally { await f.close(); }
});
function authority(): BffAuthority {
  return { async resolve(_r, audience) { return { audience, contextId: 'server-context' }; }, async requireCsrf(req) { if (req.headers.get('x-csrf-token') !== 'fixture') throw new WireError(403); },
    async csrfToken() { return 'fixture'; }, async credentials() { return credentials; }, async requireDisclosure() {}, async beginMutation() { return { assertCurrent() {}, async confirmed() {}, async uncertain() {} }; } };
}

test('authorized version-zero Payment read succeeds through HTTP, BFF and browser projection', async () => {
  let calls = 0; const f = await upstream((req, res) => {
    calls++; assert.equal(req.url, '/api/v1/payments/' + id); assert.equal(req.headers.authorization, credentials.authorization);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ...payment, version: 0 }));
  });
  try {
    const bff = createServiceBff({ assertReady() {}, origin: 'https://bff.test', audience: 'MARKETPLACE', timeoutMs: 2000, authority: authority(), clients: createInternalClients({ payments: config(f.origin) }) });
    let status: number | undefined;
    const browser = createBrowserServices((async (url, init) => { const req = new Request('https://bff.test' + url, init); const response = await bff(req, new URL(req.url).pathname.slice('/api/v1/'.length).split('/')); status = response.status; return response; }) as typeof fetch);
    const result = await browser.call('payments.read', { id }); assert.equal(status, 200); assert.equal(result.kind, 'success');
    if (result.kind === 'success') { assert.equal(result.value.version, 0); assert.equal(result.value.grossMinor, '1000'); }
    assert.equal(calls, 1);
  } finally { await f.close(); }
});

test('Payment versions reject negatives/fractions/overflow while monetary and other positive bounds remain strict', () => {
  for (const version of [-1, 0.5, 2147483648, Number.MAX_SAFE_INTEGER + 1, '0', null])
    assert.throws(() => project('payments.read', { ...payment, version }, { id }));
  for (const budgetMinor of [0, -1, 0.5]) {
    assert.throws(() => project('jobs.read', { ...job, budgetMinor }, { id }));
    assert.throws(() => requestSpec('jobs.publish', { requestId: id, title: 'Job', description: 'Description', budgetMinor }));
  }
  assert.throws(() => project('jobs.read', { ...job, revision: 0 }, { id }));
});
test('BFF preserves origin/CSRF, separate audience and post-cleanup disclosure checks over real HTTP upstream', async () => {
  let calls = 0; const f = await upstream((_req, res) => { calls++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(job)); });
  const a = authority(), deps = { assertReady() {}, origin: 'https://bff.test', audience: 'MARKETPLACE' as const, timeoutMs: 500, authority: a, clients: createInternalClients({ marketplace: config(f.origin) }) };
  try { const bff = createServiceBff(deps), request = (origin = deps.origin) => new Request(deps.origin + '/api/v1/jobs', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' });
    assert.equal((await bff(request('https://other.test'), ['jobs'])).status, 403); assert.equal((await bff(request(), ['jobs'])).status, 403); assert.equal(calls, 0);
    assert.equal((await bff(new Request(deps.origin + '/api/v1/jobs/' + id, { headers: { authorization: 'Bearer browser-controlled', cookie: 'not-forwarded' } }), ['jobs', id])).status, 200);
    a.requireDisclosure = async () => { throw new WireError(403); };
    assert.equal((await bff(new Request(deps.origin + '/api/v1/jobs/' + id), ['jobs', id])).status, 403);
    a.resolve = async () => ({ audience: 'ADMIN', contextId: 'wrong' });
    assert.equal((await bff(new Request(deps.origin + '/api/v1/jobs/' + id), ['jobs', id])).status, 403);
  } finally { await f.close(); }
});
test('expired credential resolution cannot dispatch a late upstream request', async () => {
  let calls = 0; const f = await upstream((_req, res) => { calls++; res.end(); }); let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), a = authority(); a.credentials = async () => { await held; return credentials; };
  try { const bff = createServiceBff({ assertReady() {}, origin: 'https://bff.test', audience: 'MARKETPLACE', timeoutMs: 10, authority: a, clients: createInternalClients({ marketplace: config(f.origin) }) });
    assert.equal((await bff(new Request('https://bff.test/api/v1/jobs'), ['jobs'])).status, 503); release(); await new Promise(resolve => setImmediate(resolve)); assert.equal(calls, 0);
  } finally { await f.close(); }
});
test('uncertain durable mutation completion retains the original intent and never retries the upstream write', async () => {
  let calls = 0, entered = 0, uncertain = 0; const f = await upstream((_req, res) => { calls++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(job)); });
  const a = authority(); a.beginMutation = async () => { if (entered++) throw new WireError(); return { assertCurrent() {}, async confirmed() { throw Error('Lost custody ACK'); }, async uncertain() { uncertain++; } }; };
  const bff = createServiceBff({ assertReady() {}, origin: 'https://bff.test', audience: 'MARKETPLACE', timeoutMs: 500, authority: a, clients: createInternalClients({ marketplace: config(f.origin) }) });
  const send = () => bff(new Request('https://bff.test/api/v1/jobs', { method: 'POST', headers: { origin: 'https://bff.test', 'content-type': 'application/json', 'x-csrf-token': 'fixture' }, body: JSON.stringify(fixtures.find(([op]) => op === 'jobs.publish')![1]) }), ['jobs']);
  try { assert.equal((await send()).status, 503); assert.equal(uncertain, 1); assert.equal((await send()).status, 503); assert.equal(calls, 1); } finally { await f.close(); }
});
test('normal runtime denies every new route; malformed inputs and duplicate keys cannot select another upstream', async () => {
  assert.equal(domainAttachmentReady, false); assert.equal((await denied(new Request('https://bff.test/api/v1/jobs'), ['jobs'])).status, 503);
  assert.equal((await denied(new Request('https://bff.test/api/v1/auth/admission/context'), ['auth', 'admission', 'context'])).status, 404);
  assert.throws(() => requestSpec('jobs.read', { id: '../../auth/login' })); assert.throws(() => requestSpec('jobs.list', { callerId: id } as Inputs['jobs.list']));
  for (const text of ['{"a":1,"a":2}', '{"a":{"x":1,"x":2}}', '{"a":1,"\\u0061":2}']) assert.throws(() => strictJson(text));
  assert.deepEqual(strictJson('{"a":[{"b":"x,{}"},{"b":2}]}'), { a: [{ b: 'x,{}' }, { b: 2 }] });
});
test('browser mutation sends CSRF through BFF and retains pending suppression across a changed payload', async () => {
  let writes = 0; const fetcher = (async (url, init) => {
    if (String(url) === '/api/v1/client-context') return Response.json({ csrfToken: 'csrf' });
    writes++; assert.equal(new Headers(init?.headers).get('x-csrf-token'), 'csrf'); return Response.json({ code: 'AUTH_UNAVAILABLE' }, { status: 503 });
  }) as typeof fetch;
  const c = createBrowserServices(fetcher), input = fixtures.find(([op]) => op === 'jobs.publish')![1] as Inputs['jobs.publish'];
  assert.equal((await c.call('jobs.publish', input)).kind, 'pending'); assert.equal((await c.call('jobs.publish', { ...input, requestId: randomUUID(), title: 'Different' })).kind, 'pending'); assert.equal(writes, 1);
});
test('browser deadline and malformed success remain unavailable without a synthetic result', async () => {
  assert.equal((await createBrowserServices((async () => new Promise<Response>(() => {})) as typeof fetch, 5).call('jobs.list', {})).kind, 'unavailable');
  assert.equal((await createBrowserServices((async () => Response.json({ items: null })) as typeof fetch).call('jobs.list', {})).kind, 'unavailable');
});

test('Auth current adapter validates the original selected session and never treats unavailability as invalid or replacement authority', async () => {
  let status = 200, sid = id;
  const f = await upstream((_req, res) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(status === 401 ? { code: 'SESSION_INVALID' } : { status: 'ACTIVE', audience: 'marketplace', sessionId: sid })); });
  try { const current = createAuthCurrentAdapter({ clients: createInternalClients({ auth: config(f.origin) }), async authorize(original) { assert.ok(Object.isFrozen(original.admission)); return { sessionId: id, budget: budget(), credentials }; } });
    assert.equal((await current(binding, 'server-token')).status, 'ACTIVE'); sid = randomUUID(); await assert.rejects(current(binding, 'server-token'));
    status = 401; assert.equal((await current(binding, 'server-token')).status, 'INVALID'); status = 503; await assert.rejects(current(binding, 'server-token'));
  } finally { await f.close(); }
});
test('browser client cannot call the private Auth session proof transport', async () => {
  let calls = 0; const c = createBrowserServices((async () => { calls++; return Response.json({}); }) as typeof fetch);
  assert.equal((await c.call('auth.check', { accessToken: 'never-send-browser-secret' })).kind, 'unavailable'); assert.equal(calls, 0);
});

test('configuration cannot downgrade private traffic or install an unbounded deadline', () => {
  assert.throws(() => createInternalClients({ marketplace: { ...config('http://public.invalid'), allowDisposableLoopback: true } }));
  assert.throws(() => createInternalClients({ marketplace: { ...config('https://private.test'), timeoutMs: Infinity } }));
  assert.throws(() => createInternalClients({ marketplace: { ...config('https://private.test'), maxInFlight: 0 } }));
  assert.throws(() => createInternalClients({ marketplace: { ...config('https://localhost'), disposableSocketPath: '/tmp/socket', allowDisposableLoopback: false } }));
  assert.throws(() => createBrowserServices(fetch, Infinity));
});
