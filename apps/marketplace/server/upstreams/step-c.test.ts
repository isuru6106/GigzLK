import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createAnonymousJobs } from '../jobs/anonymous-jobs.ts';
import { parseDiscovery, discoveryUrl } from '../../lib/discovery.ts';
test('Step C anonymous allowlist reaches real local HTTP without browser/session credentials', async () => {
  let calls = 0;
  const id = '11111111-1111-4111-8111-111111111111';
  const server = createServer((request, response) => {
    calls++;
    assert.equal(request.url, `/public/v1/marketplace/jobs?q=paint&after=${id}&limit=10`);
    assert.equal(request.headers.authorization, undefined); assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers['x-csrf-token'], undefined);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({items:[],nextCursor:null}));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:'+(server.address() as {port:number}).port;
  try {
    const handler = createAnonymousJobs(origin);
    const input = parseDiscovery(new URLSearchParams(`q=paint&after=${id}&limit=10`));
    const url = discoveryUrl(input).replace('/jobs?', '/api/v1/jobs?');
    const result = await handler(new Request('http://localhost'+url, {headers:{cookie:'synthetic',authorization:'Bearer synthetic','x-csrf-token':'synthetic'}}), ['jobs']);
    assert.equal(result.status,200); assert.equal(result.headers.get('cache-control'),'no-store');
    assert.deepEqual(await result.json(), {items:[],nextCursor:null});
    for (const selector of ['minPay=1','maxPay=10','sort=newest','category=events','location=Colombo','shiftType=night'])
      assert.equal((await handler(new Request('http://localhost/api/v1/jobs?'+selector), ['jobs'])).status,400);
    assert.equal(calls,1);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
