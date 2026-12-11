import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createInternalClients } from '../../../../packages/bff/internal-http.ts';
import { createServiceBff } from '../../../../packages/bff/http.ts';
import { createBrowserServices } from '../../../../packages/bff/browser.ts';
import { actionSpec, actionProject, type OwnerAction, type OwnerActionInputs } from '../../../../packages/bff/owner-actions.ts';
const resource = randomUUID(), op = randomUUID();
const progress = { courseId: resource, revision: 1, acknowledgedLessons: [], status: 'IN_PROGRESS', evidence: 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT', learnerId: 'private-never-disclose' };
const cases: [OwnerAction, OwnerActionInputs[OwnerAction], unknown][] = [
  ['learning.enrol', { operationId: op, courseId: resource, publishedRevision: 1 }, progress],
  ['learning.acknowledge', { operationId: op, courseId: resource, lessonId: randomUUID(), expectedRevision: 1 }, progress],
  ['crew.create', { operationId: op, crewId: resource, name: 'My crew' }, { crewId: resource, state: 'ACTIVE', revision: 1, actor: 'private-never-disclose' }],
  ['crew.join', { operationId: op, crewId: resource }, { crewId: resource, workerId: randomUUID(), revision: 2, membership: 'JOINED', acceptsWork: false }],
  ['disputes.open', { operationId: op, correlationId: randomUUID(), assignmentId: resource, reasonCode: 'WORK_SCOPE', description: 'Please review' }, { caseId: randomUUID(), version: '9007199254740993', status: 'OPEN', eventId: randomUUID() }],
];
for (const [operation, input, output] of cases) test(`owner action ${operation}: exact private command and headers follow durable intent/CSRF before disclosure`, async () => {
  const spec = actionSpec(operation, input), events: string[] = [];
  const server = createServer(async (req, res) => {
    assert.equal(events[0], 'intent'); events.push('upstream'); assert.equal(req.url, spec.path); assert.equal(req.headers['idempotency-key'], op);
    if (operation === 'disputes.open') assert.equal(req.headers['x-correlation-id'], (input as OwnerActionInputs['disputes.open']).correlationId);
    const chunks = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()), spec.body);
    res.statusCode = 201; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(output));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  try {
    const clients = createInternalClients({ [spec.service]: { origin, timeoutMs: 1000, maxInFlight: 1, failureThreshold: 2, cooldownMs: 1000, allowDisposableLoopback: true } });
    const bff = createServiceBff({ origin: 'https://bff.test', audience: 'MARKETPLACE', timeoutMs: 2000, clients, assertReady() {},
      authority: { async resolve() { return { audience: 'MARKETPLACE', contextId: 'test-only' }; }, async credentials() { return { authorization: 'Bearer fixture' }; }, async requireCsrf(req) { assert.equal(req.headers.get('x-csrf-token'), 'fixture'); }, async csrfToken() { return 'fixture'; }, async requireDisclosure() { events.push('disclosure'); },
        async beginMutation(_c, selected, original) { assert.equal(selected, operation); assert.deepEqual(original, input); events.push('intent'); return { assertCurrent() {}, async confirmed() { events.push('confirmed'); }, async uncertain() { events.push('uncertain'); } }; } } });
    const browser = createBrowserServices((async (url, init) => { const headers = new Headers(init?.headers); if (init?.method === 'POST') headers.set('origin', 'https://bff.test'); const req = new Request('https://bff.test' + url, { ...init, headers }); return bff(req, new URL(req.url).pathname.slice('/api/v1/'.length).split('/')); }) as typeof fetch);
    const result = await browser.call(operation, input); assert.equal(result.kind, 'success'); assert.ok(!JSON.stringify(result).includes('private-never-disclose'));
    if (operation === 'crew.join') { assert.equal(result.kind, 'success'); if (result.kind === 'success') assert.deepEqual(result.value, { id: resource, state: 'JOINED', revision: '2' }); assert.ok(!JSON.stringify(result).includes('workerId')); }
    assert.deepEqual(events, ['intent', 'upstream', 'confirmed', 'disclosure']);
  } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
});

test('crew join rejects incomplete or non-joined membership without reclassifying it as active work', () => {
  const input = { operationId: op, crewId: resource }, joined = { crewId: resource, workerId: randomUUID(), revision: 2, membership: 'JOINED', acceptsWork: false };
  for (const response of [{ crewId: resource, state: 'ACTIVE', revision: 2 }, { ...joined, membership: 'INVITED' }, { ...joined, acceptsWork: true }, { ...joined, workerId: undefined }, { ...joined, crewId: randomUUID() }])
    assert.throws(() => actionProject('crew.join', response, input));
});
test('participation cannot inject actor identities, change command fields or omit original idempotency selectors', () => {
  assert.throws(() => actionSpec('learning.enrol', { operationId: op, courseId: resource, publishedRevision: 1, learnerId: resource } as OwnerActionInputs['learning.enrol']));
  assert.throws(() => actionSpec('crew.join', { operationId: '', crewId: resource }));
  assert.throws(() => actionSpec('disputes.open', { operationId: op, correlationId: 'not-a-uuid', assignmentId: resource, reasonCode: 'WORK_SCOPE', description: 'Review' }));
});
