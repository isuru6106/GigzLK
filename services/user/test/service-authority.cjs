const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { UnauthorizedException } = require('@nestjs/common');
const { UserServiceAuthority } = require('../dist/user-service-authority');
const { UserHttpModule } = require('../dist/user-http.module');

test('User accepts a trusted Marketplace assertion once and rejects wrong callers before lookup', async () => {
  assert.equal(new URL(process.env.USER_TEST_DATABASE_URL).pathname, '/gigzlk_user_test');
  const pool = new Pool({ connectionString: process.env.USER_TEST_DATABASE_URL });
  let app;
  try {
    await pool.query(readFileSync(join(__dirname, '../migrations/002_service_assertion_replay.sql'), 'utf8'));
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const trust = { issuer: 'marketplace', subject: 'marketplace', audience: 'user',
      keys: new Map([['test', publicKey]]) };
    let lookups = 0;
    const authority = new UserServiceAuthority(pool, trust,
      async () => { throw new UnauthorizedException(); });
    // Real HTTP controller and admission, with a query spy for the profile lookup.
    const lookupPool = {
      async query(sql, values) {
        lookups++;
        assert.match(sql, /SELECT revision, state FROM user_profile/);
        return { rows: [{ state: 'ACTIVE', revision: 7 }] };
      },
    };
    app = await NestFactory.create(UserHttpModule.withOptions({
      pool: lookupPool, authority,
    }), { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const endpoint = (await app.getUrl()) + '/internal/v1/users/eligibility';
    const accountId = randomUUID();
    const signToken = (changes = {}, headerText) => {
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: 'marketplace', sub: 'marketplace', aud: 'user',
        jti: randomUUID().replaceAll('-', ''), iat: now, exp: now + 30, ...changes };
      const encode = s => Buffer.from(s).toString('base64url');
      const input = encode(headerText || JSON.stringify({
        alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'test',
      })) + '.' + encode(JSON.stringify(claims));
      return input + '.' + sign('sha256', Buffer.from(input), privateKey).toString('base64url');
    };
    const post = async (token, path = endpoint) => {
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json',
          ...(token && { Authorization: 'Bearer ' + token }) },
        body: JSON.stringify({ accountId, kind: 'WORKER' }),
      });
      return { status: response.status, body: await response.json() };
    };
    const token = signToken();
    const results = await Promise.all([post(token), post(token)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
    assert.deepEqual(results.find(r => r.status === 200).body,
      { accountId, kind: 'WORKER', eligible: true, revision: 7 });
    assert.equal(lookups, 1);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM user_service_assertion_replay')).rows[0].n, 1);
    for (const invalid of [
      undefined, signToken({ iss: 'other' }), signToken({ sub: 'other' }),
      signToken({ aud: 'auth' }), signToken({ exp: 0 }), signToken({ iat: 0, exp: 30 }),
      signToken({ jti: 'invalid' }),
      signToken({}, '{"alg":"RS256","typ":"gigzlk-service-assertion+jwt","kid":"test","kid":"test"}'),
      token.replace(/\.[^.]+$/, '.AAAA'),
    ]) {
      assert.equal((await post(invalid)).status, 401);
    }
    assert.equal(lookups, 1);
    assert.equal((await post(signToken(), endpoint + '?alias=1')).status, 401);
    // Service assertions cannot authenticate an owner profile operation.
    assert.equal((await fetch((await app.getUrl()) + '/internal/v1/users/me/profiles/WORKER', {
      headers: { Authorization: 'Bearer ' + signToken() },
    })).status, 401);

    const failing = new UserServiceAuthority({
      async query() { throw new Error('TEST_ONLY_STORE_FAILURE'); },
    }, trust, async () => { throw new UnauthorizedException(); });
    await assert.rejects(() => failing.requireEligibilityRead({
      method: 'POST', url: '/internal/v1/users/eligibility',
      rawHeaders: ['Authorization', 'Bearer ' + signToken()],
    }), e => e.getStatus() === 503 && e.getResponse().code === 'AUTH_UNAVAILABLE');
    await assert.rejects(() => authority.requireEligibilityRead({
      method: 'POST', url: '/internal/v1/users/eligibility',
      rawHeaders: ['Authorization', 'Bearer ' + token, 'authorization', 'Bearer ' + token],
    }), e => e.getStatus() === 401);
    // Snapshot the trust map rather than trusting later mutation by the caller.
    trust.keys.clear();
    assert.equal((await post(signToken())).status, 200);
  } finally {
    await app?.close();
    await pool.end();
  }
});
