import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createInternalClients } from '../../../../packages/bff/internal-http.ts';
import { createServiceBff } from '../../../../packages/bff/http.ts';
import { createBrowserServices } from '../../../../packages/bff/browser.ts';
import { domainSpec, domainRoute, type DomainInputs, type DomainOperation } from '../../../../packages/bff/owner-contracts.ts';
const id = randomUUID(), stamp = '2026-12-11T00:00:00.000000Z';
const cases: [DomainOperation, DomainInputs[DomainOperation], unknown][] = [
  ['ops.schedules', { id, from: stamp, until: '2026-12-12T00:00:00Z' }, { schedules: [{ id: randomUUID(), assignmentId: id, startsAt: stamp, endsAt: '2026-12-11T01:00:00Z', timeZone: 'Asia/Colombo', status: 'SCHEDULED', version: '9007199254740993', private: 'never-disclose' }] }],
  ['learning.course', { id }, { id, revision: 1, state: 'PUBLISHED', title: 'Course', lessons: [], answerKey: 'never-disclose' }],
  ['learning.progress', { id }, { courseId: id, revision: 1, status: 'IN_PROGRESS', acknowledgedLessons: [], learnerId: 'never-disclose', evidence: 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT' }],
  ['learning.badge', { id }, { badgeId: id, assessmentVersion: 1, status: 'ACTIVE', learner: 'never-disclose' }],
  ['crew.members', { id }, { crewId: id, revision: 1, state: 'ACTIVE', members: [{ workerId: 'never-disclose' }] }],
  ['crew.staffing', { id }, { requestId: id, revision: 1, state: 'OPEN', roles: [{ workerId: 'never-disclose' }] }],
  ['crew.assignment', { id }, { operationId: id, revision: 1, status: 'PENDING', confirmation: 'never-disclose' }],
  ['disputes.read', { id }, { caseId: id, version: '9007199254740993', status: 'OPEN', privateNotes: 'never-disclose' }],
  ['disputes.history', { id, afterVersion: '0' }, [{ version: '9007199254740993', action: 'OPENED', createdAt: stamp, privateNotes: 'never-disclose' }]],
];
for (const [operation, input, upstream] of cases) test(`owner handoff ${operation}: canonical HTTP route, safe projection and browser/BFF mapping`, async () => {
  const spec = domainSpec(operation, input); let calls = 0;
  const server = createServer((req, res) => { calls++; assert.equal(req.url, spec.path); assert.equal(req.method, 'GET'); assert.equal(req.headers.authorization, 'Bearer fixture'); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(upstream)); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  try {
    const clients = createInternalClients({ [spec.service]: { origin, timeoutMs: 1000, maxInFlight: 1, failureThreshold: 2, cooldownMs: 1000, allowDisposableLoopback: true } });
    const bff = createServiceBff({ origin: 'https://bff.test', audience: 'MARKETPLACE', timeoutMs: 2000, assertReady() {}, clients,
      authority: { async resolve() { return { audience: 'MARKETPLACE', contextId: 'fixture' }; }, async credentials() { return { authorization: 'Bearer fixture' }; }, async requireCsrf() {}, async csrfToken() { return 'fixture'; }, async requireDisclosure() {}, async beginMutation() { throw Error('Readonly'); } } });
    const browser = createBrowserServices((async (url, init) => { const request = new Request('https://bff.test' + String(url), init); return bff(request, new URL(request.url).pathname.slice('/api/v1/'.length).split('/')); }) as typeof fetch);
    const result = await browser.call(operation, input); assert.equal(result.kind, 'success'); assert.ok(!JSON.stringify(result).includes('never-disclose')); assert.equal(calls, 1);
    if (operation === 'disputes.read' || operation === 'ops.schedules') assert.ok(JSON.stringify(result).includes('9007199254740993'));
  } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
});
test('owner reads reject actor injection, duplicate windows, out-of-range versions and reversed schedule ranges', () => {
  assert.throws(() => domainSpec('learning.progress', { id, actorId: id } as DomainInputs['learning.progress']));
  assert.throws(() => domainRoute('GET', ['operations', 'assignments', id, 'schedules'], new URLSearchParams('from=a&from=b&until=c')));
  assert.throws(() => domainSpec('ops.schedules', { id, from: '2026-12-12T00:00:00Z', until: stamp }));
  assert.throws(() => domainSpec('disputes.history', { id, afterVersion: '9223372036854775808' }));
});
