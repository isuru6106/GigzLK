import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServiceBff, type BffAuthority } from '../../../../packages/bff/http.ts';
import { createInternalClients, JobFilterUnavailableError } from '../../../../packages/bff/internal-http.ts';
import { createMarketplaceDispatch } from './search-dispatch.ts';

test('protected browser search preserves only the allowlisted domain denial after fresh disclosure', async (t) => {
  let status = 503, body = JSON.stringify({ code: 'JOB_FILTER_NOT_AVAILABLE', message: 'Private upstream detail' });
  let contentType = 'application/json', calls = 0, disclosures = 0, anonymous = 0;
  let denied: 'resolve' | 'credentials' | 'disclosure' | undefined;
  let revokeDuringResponse = false;
  const upstream = createServer((_request, response) => {
    calls++;
    if (revokeDuringResponse) denied = 'disclosure';
    response.writeHead(status, { 'Content-Type': contentType });
    response.end(body);
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const authority: BffAuthority = {
    async resolve(_request, audience) {
      if (denied === 'resolve') throw new JobFilterUnavailableError();
      return { contextId: 'synthetic-current-session', audience };
    },
    async credentials() {
      if (denied === 'credentials') throw Error('Current authority unavailable');
      return { authorization: 'Bearer synthetic-test-only' };
    },
    async requireDisclosure() {
      disclosures++;
      if (denied === 'disclosure') throw Error('Session revoked during upstream wait');
    },
    async requireCsrf() { throw Error('No mutations'); },
    async csrfToken() { throw Error('No bootstrap'); },
    async beginMutation() { throw Error('No mutations'); },
  };
  const bff = createServiceBff({
    origin: 'https://bff.test', audience: 'MARKETPLACE', timeoutMs: 2000,
    assertReady() {}, authority,
    clients: createInternalClients({ marketplace: {
      origin: 'http://127.0.0.1:' + (upstream.address() as { port: number }).port,
      allowDisposableLoopback: true, timeoutMs: 1000, maxInFlight: 2,
      failureThreshold: 100, cooldownMs: 1000,
    } }),
  });
  const dispatch = createMarketplaceDispatch(async () => {
    anonymous++;
    throw Error('Protected errors must not fall back to anonymous browsing');
  }, bff);
  const get = (query = 'sort=id_asc&category=EVENTS', path = ['jobs']) => dispatch(
    new Request('https://bff.test/api/v1/' + path.join('/') + '?' + query), path,
  );
  const pending = async (response: Response) => {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING' });
  };
  try {
    await t.test('all three metadata selectors return the exact safe 503 payload, without backend text', async () => {
      for (const query of ['category=EVENTS', 'location=LK-11', 'shiftType=NIGHT']) {
        const before = disclosures;
        const response = await get('sort=id_asc&' + query);
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { code: 'JOB_FILTER_NOT_AVAILABLE' });
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(disclosures, before + 1);
      }
    });
    await t.test('resolution and credential failures never reach the upstream or masquerade as a filter denial', async () => {
      for (const stage of ['resolve', 'credentials'] as const) {
        const before = calls;
        denied = stage;
        await pending(await get());
        assert.equal(calls, before);
      }
      denied = undefined;
    });
    await t.test('revocation during the upstream wait still withholds the domain denial', async () => {
      revokeDuringResponse = true;
      const before = disclosures;
      await pending(await get());
      assert.equal(disclosures, before + 1);
      revokeDuringResponse = false;
      denied = undefined;
    });
    await t.test('unknown, malformed, duplicate-key, oversized and non-JSON errors stay AUTH_UNAVAILABLE', async () => {
      for (const value of [
        { text: '{"code":"AUTH_UNAVAILABLE"}', type: 'application/json' },
        { text: '{"code":"UNKNOWN_BACKEND_ERROR"}', type: 'application/json' },
        { text: '{', type: 'application/json' },
        { text: '{"code":"JOB_FILTER_NOT_AVAILABLE","code":"AUTH_UNAVAILABLE"}', type: 'application/json' },
        { text: JSON.stringify({ code: 'JOB_FILTER_NOT_AVAILABLE', detail: 'x'.repeat(4096) }), type: 'application/json' },
        { text: '{"code":"JOB_FILTER_NOT_AVAILABLE"}', type: 'text/plain' },
      ]) {
        body = value.text; contentType = value.type;
        await pending(await get());
      }
      contentType = 'application/json';
    });
    await t.test('service authentication failures and other operations cannot use the domain mapping', async () => {
      status = 401; body = '{"code":"SERVICE_AUTH_INVALID"}';
      await pending(await get());
      status = 503; body = '{"code":"JOB_FILTER_NOT_AVAILABLE"}';
      const path = ['jobs', '11111111-1111-4111-8111-111111111111'];
      await pending(await bff(new Request('https://bff.test/api/v1/' + path.join('/')), path));
    });
    await t.test('supported metadata responses succeed and strip private upstream fields', async () => {
      status = 200;
      const id = '11111111-1111-4111-8111-111111111111';
      body = JSON.stringify({ items: [{ id, title: 'Declared event', description: 'Public job', budgetMinor: 1000,
        state: 'OPEN', revision: 2, publishedAt: '2026-12-18T00:00:00.000Z',
        publisherId: 'private-owner', internalAuthority: 'private', metadata_version: 'GIGZLK_JOB_FILTERS_V1' }], nextCursor: null });
      for (const query of ['category=EVENTS', 'location=LK-11', 'shiftType=NIGHT', 'category=EVENTS&location=LK-11&shiftType=NIGHT']) {
        const response = await get('sort=id_asc&'+query);
        assert.equal(response.status, 200);
        const output = await response.json();
        assert.deepEqual(Object.keys(output.items[0]).sort(), ['id','title','description','budgetMinor','state','revision','publishedAt'].sort());
      }
      body = '{"items":[],"nextCursor":null}';
      assert.deepEqual(await (await get('sort=id_asc&category=HOSPITALITY')).json(), {items: [], nextCursor: null});
    });
    await t.test('unfiltered successful search retains the existing result contract', async () => {
      status = 200; body = '{"items":[],"nextCursor":null}';
      const response = await get('sort=id_asc');
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { items: [], nextCursor: null });
    });
    assert.equal(anonymous, 0);
  } finally {
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});
