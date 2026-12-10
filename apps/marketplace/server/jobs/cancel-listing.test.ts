import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createListingCancellationHandler, ListingAccessDenied, type ListingCancellation, type ListingCancellationDependencies, type SessionState } from './cancel-listing.ts';
import { POST } from '../../app/api/v1/jobs/[jobId]/cancel/route.ts';
import { domainAttachmentReady } from './runtime.ts';

const origin = 'https://marketplace.example.test';
function fixture() {
  const jobId = randomUUID(), actor = { accountId: randomUUID(), sessionId: randomUUID(), accessToken: 'synthetic-server-only-token', contextId: 'context', epoch: 'epoch', fence: 1 };
  const events: string[] = [], rows = new Map<string, { command: ListingCancellation; complete: boolean }>();
  let state: SessionState = 'ACTIVE', denial: number | undefined, response = 200, badEcho = false, disclosed = true, ready = true;
  let afterClose: SessionState | undefined, completion = true;
  const deps: ListingCancellationDependencies = {
    origin, timeoutMs: 1000, assertDomainAttachmentReady() { if (!ready) throw Error('Disabled'); },
    sessions: { async resolve() { events.push('resolve'); if (denial) throw new ListingAccessDenied(denial as 401 | 403); return actor; },
      async state() { return state; }, async requireCsrf() { events.push('csrf'); }, async requirePublisher() { events.push('publisher'); },
      async requireDisclosure() { if (!disclosed) throw new ListingAccessDenied(403); } },
    store: { async prepare(command) {
      events.push('prepare'); const existing = rows.get(command.operationId);
      if (existing) { assert.deepEqual(existing.command, command); return existing.complete ? 'COMPLETE' : 'PENDING'; }
      rows.set(command.operationId, { command, complete: false }); return 'RESERVED';
    }, async complete(command) { events.push('complete'); if (completion) rows.get(command.operationId)!.complete = true; return completion; } },
    enterListing() { events.push('enter'); return { assertCurrent() {}, remainingMs: () => 900, listingClosed() { events.push('listing-closed'); }, confirmed(kind) { events.push(kind); }, uncertain() { events.push('uncertain'); } }; },
    async close(command) { events.push('close'); if (afterClose) state = afterClose; return { status: response, body: {
      id: badEcho ? randomUUID() : command.jobId, publisherId: command.publisherId, state: 'CLOSED', revision: command.expectedRevision + 1,
      accessToken: actor.accessToken, privateBackendField: 'never-deliver',
    } }; },
  };
  const request = (body = '{"expectedRevision":1}') => new Request(origin + '/api/v1/jobs/' + jobId + '/cancel', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body });
  return { actor, jobId, events, rows, deps, request, run: () => createListingCancellationHandler(deps)(request(), jobId),
    state(value: SessionState) { state = value; }, deny(value: number) { denial = value; }, response(value: number) { response = value; },
    wrongEcho() { badEcho = true; }, revokeDisclosure() { disclosed = false; }, disable() { ready = false; },
    afterClose(value: SessionState) { afterClose = value; }, uncertainCompletion() { completion = false; } };
}

test('actual Next listing cancellation route stays default-denying without selecting dependencies', async () => {
  const f = fixture(); assert.equal(domainAttachmentReady, false);
  const result = await POST(f.request(), { params: Promise.resolve({ jobId: f.jobId }) });
  assert.equal(result.status, 503); assert.deepEqual(await result.json(), { code: 'AUTH_UNAVAILABLE' });
  assert.equal(result.headers.get('cache-control'), 'no-store'); assert.equal(result.headers.get('set-cookie'), null);
  f.disable(); assert.equal((await f.run()).status, 503); assert.deepEqual(f.events, []);
});

test('listing handler awaits asynchronous entry, close evidence, completion settlement and uncertain persistence', async () => {
  const f = fixture(); let release!: () => void, settled = false;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const enterListing = async () => {
    f.events.push('async-entry'); await Promise.resolve();
    return { assertCurrent() {}, remainingMs: () => 900,
      async listingClosed() { f.events.push('recording-close'); await barrier; f.events.push('recorded-close'); },
      async confirmed() { await Promise.resolve(); settled = true; }, async uncertain() { await Promise.resolve(); f.events.push('durable-uncertain'); } };
  };
  const result = createListingCancellationHandler({ ...f.deps, enterListing })(f.request(), f.jobId);
  while (!f.events.includes('recording-close')) await new Promise(resolve => setImmediate(resolve));
  assert.ok(!f.events.includes('complete')); assert.equal(settled, false);
  release(); assert.equal((await result).status, 200); assert.equal(settled, true);
  assert.ok(f.events.indexOf('recorded-close') < f.events.indexOf('complete'));
});

test('async journal settlement failure withholds success and awaits uncertainty without losing the known close', async () => {
  const f = fixture(); let closed = false, uncertain = false;
  const enterListing = async () => ({ assertCurrent() {}, remainingMs: () => 900,
    async listingClosed() { closed = true; }, async confirmed() { throw Error('Journal ACK lost'); },
    async uncertain() { await Promise.resolve(); uncertain = true; } });
  assert.equal((await createListingCancellationHandler({ ...f.deps, enterListing })(f.request(), f.jobId)).status, 503); assert.equal(closed, true); assert.equal(uncertain, true);
  assert.equal([...f.rows.values()][0].complete, true);
});
for (const status of [401, 403]) test(`pre-transaction ${status} remains distinct and cannot reserve or dispatch a listing operation`, async () => {
  const f = fixture(); f.deny(status); const result = await f.run();
  assert.equal(result.status, status); assert.deepEqual(f.events, ['resolve']); assert.equal(f.rows.size, 0);
});
for (const state of ['QUARANTINED', 'RECOVERY_PENDING'] as const) test(`session ${state} propagates pending without a listing write or replacement`, async () => {
  const f = fixture(); f.state(state); const result = await f.run();
  assert.equal(result.status, 503); assert.equal((await result.json()).recovery, 'PENDING'); assert.deepEqual(f.events, ['resolve']);
});
test('strict listing body rejects duplicate/unknown identity fields, invalid revision and oversized JSON before reservation', async () => {
  const f = fixture(), handler = createListingCancellationHandler(f.deps);
  for (const body of ['{}', '{"expectedRevision":1,"expectedRevision":1}', '{"expectedRevision":1,"publisherId":"wrong"}',
    '{"expectedRevision":0}', '{"expectedRevision":1.5}', '{"expectedRevision":2147483647}', '{"expectedRevision":1,}', ' '.repeat(513)]) {
    assert.equal((await handler(f.request(body), f.jobId)).status, 400);
  }
  assert.ok(!f.events.includes('enter')); assert.equal(f.rows.size, 0);
});
test('listing success is allowlisted and exact duplicate completion never sends another close', async () => {
  const f = fixture(), result = await f.run();
  assert.equal(result.status, 200); assert.deepEqual(await result.json(), { code: 'JOB_CLOSED', job: { id: f.jobId, state: 'CLOSED', revision: 2 } });
  assert.equal((await f.run()).status, 200); assert.equal(f.events.filter(e => e === 'close').length, 1);
  assert.ok(Object.isFrozen([...f.rows.values()][0].command)); assert.ok(!JSON.stringify([...f.rows.values()]).includes(f.actor.accessToken));
});
test('503 and altered success echoes retain original pending intent and never automatically redispatch', async () => {
  for (const fault of ['503', 'echo']) {
    const f = fixture(); if (fault === '503') f.response(503); else f.wrongEcho();
    const first = await f.run(); assert.equal(first.status, 503); assert.equal((await first.json()).recovery, 'PENDING');
    assert.ok(f.events.includes('uncertain')); const original = structuredClone([...f.rows.values()]);
    assert.equal((await f.run()).status, 503); assert.equal(f.events.filter(e => e === 'close').length, 1);
    assert.deepEqual([...f.rows.values()], original);
    f.actor.sessionId = randomUUID(); assert.equal((await f.run()).status, 503); assert.deepEqual([...f.rows.values()], original);
  }
});
for (const status of [401, 403, 409]) test(`definitive internal pre-write ${status} is preserved without claiming listing cancellation`, async () => {
  const f = fixture(); f.response(status); assert.equal((await f.run()).status, status);
  assert.ok(f.events.includes('NO_WRITE_CONFIRMED')); assert.ok(!f.events.includes('complete')); assert.ok(!f.events.includes('uncertain'));
});
test('post-write quarantine or revoked disclosure withholds success without rewriting known listing completion', async () => {
  for (const mode of ['quarantine', 'disclosure', 'completion']) {
    const f = fixture(); if (mode === 'quarantine') f.afterClose('QUARANTINED'); else if (mode === 'disclosure') f.revokeDisclosure(); else f.uncertainCompletion();
    const result = await f.run(); assert.equal(result.status, 503); assert.equal((await result.json()).recovery, 'PENDING');
    assert.ok(f.events.includes('listing-closed'));
    assert.equal(f.events.includes('WRITE_CONFIRMED'), mode !== 'completion'); assert.equal(f.events.includes('uncertain'), mode === 'completion');
    assert.equal([...f.rows.values()][0].complete, mode !== 'completion');
  }
});
test('asynchronous readiness and wrong Origin/method cannot enable the isolated listing composition', async () => {
  const f = fixture(); const asyncGate = createListingCancellationHandler({ ...f.deps, async assertDomainAttachmentReady() {} });
  assert.equal((await asyncGate(f.request(), f.jobId)).status, 503); assert.deepEqual(f.events, []);
  assert.equal((await createListingCancellationHandler(f.deps)(new Request(origin, { method: 'POST' }), f.jobId)).status, 403);
  assert.equal((await createListingCancellationHandler(f.deps)(new Request(origin), f.jobId)).status, 405);
});
test('ticket expiry during final disclosure denies success after known listing commit', async () => {
  const f = fixture(); let expired = false;
  const handler = createListingCancellationHandler({ ...f.deps,
    sessions: { ...f.deps.sessions, async requireDisclosure() { expired = true; } },
    enterListing(command, budget) { const ticket = f.deps.enterListing(command, budget); return { ...ticket, assertCurrent() { if (expired) throw Error('Expired ticket'); } }; },
  });
  const result = await handler(f.request(), f.jobId); assert.equal(result.status, 503);
  assert.ok(f.events.includes('WRITE_CONFIRMED')); assert.ok(!f.events.includes('uncertain')); assert.equal([...f.rows.values()][0].complete, true);
});
test('per-invocation ticket and selected publisher cannot be swapped across durable preparation waits', async () => {
  const f = fixture(), original = structuredClone(f.actor);
  const owner = { assertCurrent() {}, remainingMs: () => 900, listingClosed() { f.events.push('listing-closed'); }, confirmed(kind: string) { f.events.push(kind); }, uncertain() { f.events.push('uncertain'); } };
  const handler = createListingCancellationHandler({ ...f.deps, enterListing: () => owner,
    store: { ...f.deps.store, async prepare(command, budget, ticket) {
      const result = await f.deps.store.prepare(command, budget, ticket);
      f.actor.accountId = randomUUID(); f.actor.accessToken = 'replacement';
      owner.confirmed = () => { throw Error('Replaced capability'); }; return result;
    } }, async close(command, selected, budget) {
      assert.deepEqual(selected, original); assert.equal(command.publisherId, original.accountId);
      return f.deps.close(command, selected, budget);
    },
  });
  assert.equal((await handler(f.request(), f.jobId)).status, 200); assert.ok(f.events.includes('WRITE_CONFIRMED'));
});
test('lost completion ACK retains separate known listing close and uncertain intent capacity without retry', async () => {
  const f = fixture(); let active = false, knownClose = false, reached!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { reached = resolve; }), held = new Promise<void>(resolve => { release = resolve; });
  const handler = createListingCancellationHandler({ ...f.deps,
    enterListing() {
      if (active) throw Error('Original ticket still unresolved'); active = true;
      return { assertCurrent() {}, remainingMs: () => 900, listingClosed() { knownClose = true; },
        confirmed() { active = false; }, uncertain() { f.events.push('uncertain'); } };
    }, store: { ...f.deps.store, async complete(command, budget, ticket) {
      await f.deps.store.complete(command, budget, ticket); reached(); await held; throw Error('Lost completion COMMIT acknowledgement');
    } },
  });
  const pending = handler(f.request(), f.jobId); await entered;
  assert.equal(knownClose, true); assert.equal(active, true); assert.equal([...f.rows.values()][0].complete, true);
  release(); const result = await pending; assert.equal(result.status, 503); assert.equal((await result.json()).recovery, 'PENDING');
  assert.equal(active, true); assert.ok(f.events.includes('uncertain')); const original = structuredClone([...f.rows.values()]);
  assert.equal((await handler(f.request(), f.jobId)).status, 503); assert.equal(f.events.filter(e => e === 'close').length, 1);
  assert.deepEqual([...f.rows.values()], original); assert.equal(knownClose, true); assert.equal(active, true);
});
test('unavailable preflight Auth remains recovery-pending without manufacturing a listing intent', async () => {
  const f = fixture();
  const handler = createListingCancellationHandler({ ...f.deps, sessions: { ...f.deps.sessions, async resolve() { throw Error('Auth 503'); } } });
  const response = await handler(f.request(), f.jobId);
  assert.equal(response.status, 503); assert.deepEqual(await response.json(), { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING', session: 'UNCONFIRMED' });
  assert.equal(f.rows.size, 0); assert.ok(!f.events.includes('enter'));
});
