const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { AuthSessionWriteAuthority, AuthSessionCurrentAuthority } = require('../dist/auth-session-write-authority');

test('checks Auth state before domain permission and fails closed', async (t) => {
  const principal = { accountId: 'account', sessionId: 'session', audience: 'MARKETPLACE',
    expiresAt: Math.floor(Date.now() / 1000) + 60, authenticatedAt: 1 };
  let status = 200;
  let body = { status: 'ACTIVE', accountId: 'account', sessionId: 'session',
    audience: 'marketplace', sessionExpiresAt: new Date(Date.now() + 120000).toISOString(),
    authenticationMethods: ['PASSWORD'] };
  let permissions = 0;
  let requests = 0;
  const server = createServer(async (req, res) => {
    requests++;
    assert.equal(req.url, '/internal/v1/auth/session/check');
    assert.equal(req.headers.authorization, 'Bearer a.b.c');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { accessToken: 'proof' });
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const authority = new AuthSessionWriteAuthority(
    'http://127.0.0.1:' + server.address().port + '/internal/v1/auth/session/check',
    async () => 'a.b.c', { async requireWrite() { permissions++; } },
  );
  await authority.requireWrite(principal, 'PUBLISH_JOB', 'proof');
  assert.equal(permissions, 1);
  await authority.requireWrite(principal, 'READ_OWN_JOBS', 'proof');
  assert.equal(permissions, 2);
  status = 401; body = { code: 'SESSION_INVALID' };
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB', 'proof'),
    e => e.getStatus() === 401);
  await assert.rejects(() => authority.requireWrite(principal, 'READ_OWN_JOBS', 'proof'),
    e => e.getStatus() === 401);
  status = 503; body = { code: 'AUTH_UNAVAILABLE' };
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB', 'proof'),
    e => e.getStatus() === 503);
  status = 200; body = { status: 'ACTIVE', accountId: 'different' };
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB', 'proof'),
    e => e.getStatus() === 503);
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 503);
  assert.equal(permissions, 2);
  assert.equal(requests, 6);
  await t.test('direct current-session checks do not borrow a domain grant and service failures remain unavailable', async () => {
    const current = new AuthSessionCurrentAuthority('http://127.0.0.1:' + server.address().port + '/internal/v1/auth/session/check', async () => 'a.b.c');
    status=401;body={code:'SERVICE_AUTH_INVALID'};
    await assert.rejects(()=>current.requireCurrent(principal,'proof'),e=>e.getStatus()===503);
    body={code:'SERVICE_ACCESS_DENIED'};
    await assert.rejects(()=>current.requireCurrent(principal,'proof'),e=>e.getStatus()===503);
    status=200;body={status:'ACTIVE',accountId:'account',sessionId:'session',audience:'marketplace',
      sessionExpiresAt:new Date(Date.now()+120000).toISOString(),authenticationMethods:['PASSWORD']};
    await current.requireCurrent(principal,'proof');assert.equal(permissions,2);
  });
  await t.test('permission callbacks cannot substitute the originally validated principal', async () => {
    const pinned = new AuthSessionWriteAuthority('http://127.0.0.1:' + server.address().port + '/internal/v1/auth/session/check',
      async ()=>'a.b.c',{async requireWrite(value){assert.ok(Object.isFrozen(value));principal.accountId='substituted';}});
    try{await assert.rejects(()=>pinned.requireWrite(principal,'PUBLISH_JOB','proof'),e=>e.getStatus()===503);}
    finally{principal.accountId='account';}
  });
});
