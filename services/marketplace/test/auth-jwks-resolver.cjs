const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { AuthJwksResolver } = require('../dist/auth-jwks-resolver');

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' });
const key = (kid) => ({ ...rsa, kid, use: 'sig', alg: 'RS256' });

async function fixture(t) {
  const state = { requests: 0, response: {}, now: 0 };
  const server = createServer((request, response) => {
    state.requests += 1;
    assert.equal(request.url, '/.well-known/jwks.json');
    assert.equal(request.headers['accept-encoding'], 'identity');
    const { status = 200, body = JSON.stringify({ keys: [key('first')] }), headers = {}, stall } =
      state.response;
    response.writeHead(status, headers);
    if (stall) {
      response.write('{');
      return;
    }
    response.end(body);
  });
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    );
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  state.createResolver = () => new AuthJwksResolver(
    'http://127.0.0.1:' + port + '/.well-known/jwks.json',
    () => state.now,
  );
  return state;
}

test('coalesces discovery, rate-limits unknown keys and refreshes after rotation', async (t) => {
  const state = await fixture(t);
  const keys = state.createResolver();
  const [one, two, missing] = await Promise.all([
    keys.get('first'), keys.get('first'), keys.get('unknown'),
  ]);
  assert.equal(one, two);
  assert.equal(one.asymmetricKeyDetails.modulusLength, 2048);
  assert.equal(missing, null);
  assert.equal(state.requests, 1);
  await assert.rejects(() => keys.get('unknown'));
  assert.equal(state.requests, 1);

  state.now = 30_000;
  state.response.body = JSON.stringify({ keys: [key('new')] });
  assert.ok(await keys.get('new'));
  assert.equal(state.requests, 2);
  await assert.rejects(() => keys.get('first'));
});

test('a failed refresh preserves known keys only within the original freshness window', async (t) => {
  const state = await fixture(t);
  const keys = state.createResolver();
  const first = await keys.get('first');
  state.response.status = 503;
  state.now = 59_999;
  assert.equal(await keys.get('first'), first);
  assert.equal(state.requests, 1);
  state.now = 60_000;
  assert.equal(await keys.get('first'), first);
  assert.equal(state.requests, 2);
  state.now = 299_999;
  assert.equal(await keys.get('first'), first);
  state.now = 300_000;
  await assert.rejects(() => keys.get('first'));
  await assert.rejects(() => keys.get('unknown'));
});

test('validates the exact body and key-count bounds and rejects invalid responses', async (t) => {
  const state = await fixture(t);
  const body = JSON.stringify({ keys: Array.from({ length: 8 }, (_, i) => key('key-' + i)) });
  state.response.body = body.padEnd(32768, ' ');
  assert.ok(await state.createResolver().get('key-7'));
  for (const invalid of [
    { body: body.padEnd(32769, ' ') },
    { body: JSON.stringify({ keys: Array.from({ length: 9 }, (_, i) => key('key-' + i)) }) },
    { body: JSON.stringify({ keys: [key('first'), key('first')] }) },
    { body: JSON.stringify({ keys: [{ ...key('first'), d: 'AA' }] }) },
    { body: JSON.stringify({ keys: [{ ...key('first'), e: 'AQ' }] }) },
    { body: '{"keys":[],"keys":' + JSON.stringify([key('first')]) + '}' },
    { status: 302, headers: { Location: '/must-not-follow' } },
    { headers: { 'Content-Encoding': 'gzip' } },
  ]) {
    state.response = invalid;
    await assert.rejects(() => state.createResolver().get('first'));
  }
});

test('aborts a response that never finishes streaming', async (t) => {
  const state = await fixture(t);
  state.response.stall = true;
  await assert.rejects(() => state.createResolver().get('first'));
});

test('requires the configured Auth discovery path and HTTPS outside loopback', () => {
  for (const endpoint of [
    'http://auth.example/.well-known/jwks.json',
    'https://auth.example/other',
    'https://auth.example/.well-known/jwks.json?q=test',
    'https://user@auth.example/.well-known/jwks.json',
  ]) {
    assert.throws(() => new AuthJwksResolver(endpoint));
  }
});
