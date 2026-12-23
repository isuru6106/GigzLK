const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('../../user/node_modules/@nestjs/core');
const { UnauthorizedException } = require('../../user/node_modules/@nestjs/common');
const { UserHttpModule } = require('../../user/dist/user-http.module');
const { Profiles } = require('../../user/dist/profiles');
const { UserServiceAuthority } = require('../../user/dist/user-service-authority');
const { MarketplaceServiceAssertionSigner } = require('../dist/marketplace-service-assertion-signer');
const { UserProfileWriteAuthority } = require('../dist/user-profile-write-authority');

test('Marketplace eligibility observes User profile withdrawal through HTTP and PostgreSQL', async () => {
  assert.equal(new URL(process.env.USER_TEST_DATABASE_URL).pathname, '/gigzlk_user_test');
  const url = new URL(process.env.USER_TEST_DATABASE_URL);
  const admin = new Pool({ connectionString: url.href });
  const schema = 'eligibility_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  let app;
  try {
    await pool.query(readFileSync('../user/migrations/001_profiles.sql', 'utf8'));
    await pool.query(readFileSync('../user/migrations/002_service_assertion_replay.sql', 'utf8'));
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const identity = { issuer: 'marketplace', subject: 'marketplace', audience: 'user', kid: 'test' };
    const signer = new MarketplaceServiceAssertionSigner(identity, privateKey);
    const trusted = { ...identity, keys: new Map([['test', publicKey]]) };
    const profiles = new Profiles(pool);
    const principal = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const state = { expectedRevision: 0, displayName: 'Test', biography: '',
      state: 'ACTIVE', discoverable: false };
    app = await NestFactory.create(UserHttpModule.withOptions({
      pool,
      authority: new UserServiceAuthority(pool, trusted,
        async () => { throw new UnauthorizedException(); }),
    }), { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const authority = new UserProfileWriteAuthority(
      (await app.getUrl()) + '/internal/v1/users/eligibility',
      signal => signer.issue(signal),
    );
    const endpoint = (await app.getUrl()) + '/internal/v1/users/eligibility';
    const replayedToken = await signer.issue(new AbortController().signal);
    const check = async token => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: principal.accountId, kind: 'WORKER' }),
      });
      const body = await response.json();
      return { status: response.status, body };
    };
    assert.equal((await check(replayedToken)).status, 200);
    const replay = await check(replayedToken);
    assert.equal(replay.status, 401);
    assert.equal(replay.body.code, 'SERVICE_AUTH_INVALID');
    const wrongAudience = new MarketplaceServiceAssertionSigner({ ...identity, audience: 'auth' }, privateKey);
    assert.equal((await check(await wrongAudience.issue(new AbortController().signal))).status, 401);
    const denied = e => e.getStatus() === 403;
    await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'), denied);
    await profiles.save(principal, 'PUBLISHER', state);
    await authority.requireWrite(principal, 'PUBLISH_JOB');
    await assert.rejects(() => authority.requireWrite(principal, 'SUBMIT_APPLICATION'), denied);
    await profiles.save(principal, 'WORKER', state);
    await authority.requireWrite(principal, 'SUBMIT_APPLICATION');
    await profiles.save(principal, 'PUBLISHER', { ...state, expectedRevision: 1, state: 'WITHDRAWN' });
    await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'), denied);
    await authority.requireWrite(principal, 'SUBMIT_APPLICATION');
    // Eligibility belongs to the exact account and kind, not the caller's role
    // label or another user's active profile, and never grants Crew dispatch.
    const other = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    await assert.rejects(() => authority.requireWrite(other, 'SUBMIT_APPLICATION'), denied);
    await assert.rejects(() => authority.requireWrite(other, 'PUBLISH_JOB'), denied);
    await profiles.save(other, 'PUBLISHER', state);
    await authority.requireWrite(other, 'PUBLISH_JOB');
    await authority.requireWrite(other, 'REVIEW_APPLICATIONS');
    await assert.rejects(() => authority.requireWrite(other, 'SUBMIT_APPLICATION'), denied);
    const before = await pool.query('SELECT count(*) AS count FROM user_service_assertion_replay');
    await assert.rejects(() => authority.requireWrite(principal, 'DISPATCH_ASSIGNMENT'),
      e => e.getStatus() === 503 && e.getResponse().code === 'USER_UNAVAILABLE');
    const after = await pool.query('SELECT count(*) AS count FROM user_service_assertion_replay');
    assert.equal(after.rows[0].count, before.rows[0].count);
    await profiles.save(principal, 'WORKER', { ...state, expectedRevision: 1, state: 'WITHDRAWN' });
    await assert.rejects(() => authority.requireWrite(principal, 'SUBMIT_APPLICATION'), denied);
    // Retained-history operations bypass only profile eligibility, never Auth
    // or the persisted application/job participant boundary.
    for (const operation of ['READ_OWN_JOBS','READ_APPLICATIONS','WITHDRAW_APPLICATION'])
      await authority.requireWrite(principal, operation);
  } finally {
    await app?.close();
    await pool.end();
    try { await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await admin.end(); }
  }
});
