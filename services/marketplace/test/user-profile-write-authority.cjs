const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { UserProfileWriteAuthority } = require('../dist/user-profile-write-authority');

test('binds eligibility to the account and operation and denies unavailable or invalid results', async (t) => {
  let status = 200;
  let override = {};
  const calls = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/internal/v1/users/eligibility');
    assert.equal(req.headers.authorization, 'Bearer a.b.c');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks));
    calls.push(input);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ...input, eligible: true, revision: 1, ...override }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const authority = new UserProfileWriteAuthority(
    'http://127.0.0.1:' + server.address().port + '/internal/v1/users/eligibility',
    async () => 'a.b.c',
  );
  const principal = { accountId: 'test-account', audience: 'MARKETPLACE' };
  await authority.requireWrite(principal, 'PUBLISH_JOB');
  await authority.requireWrite(principal, 'SUBMIT_APPLICATION');
  assert.deepEqual(calls, [
    { accountId: 'test-account', kind: 'PUBLISHER' },
    { accountId: 'test-account', kind: 'WORKER' },
  ]);
  override = { eligible: false, revision: null };
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 403 && e.getResponse().code === 'PROFILE_INELIGIBLE');
  for (const invalid of [
    { accountId: 'other' }, { kind: 'WORKER' }, { revision: null },
    { revision: 1.5 }, { eligible: 'true' },
  ]) {
    override = invalid;
    await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
      e => e.getStatus() === 503 && e.getResponse().code === 'USER_UNAVAILABLE');
  }
  override = {};
  status = 503;
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 503);
  const beforeRecovery = calls.length;
  await authority.requireWrite(principal, 'READ_APPLICATIONS');
  await authority.requireWrite(principal, 'READ_OWN_JOBS');
  await authority.requireWrite(principal, 'WITHDRAW_APPLICATION');
  assert.equal(calls.length, beforeRecovery);
  status = 401;
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 503);
});
