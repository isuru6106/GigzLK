const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { UnauthorizedException, ForbiddenException } = require('@nestjs/common');
const { Profiles } = require('../dist/profiles');
const { UserHttpModule } = require('../dist/user-http.module');

test('profile ownership, concurrent revisions, privacy and eligibility over HTTP and PostgreSQL', async () => {
  const url = new URL(process.env.USER_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_user_test');
  const pool = new Pool({ connectionString: url.href });
  let app;
  try {
    assert.equal((await pool.query('SELECT current_database() AS name')).rows[0].name, 'gigzlk_user_test');
    await pool.query(readFileSync(join(__dirname, '../migrations/001_profiles.sql'), 'utf8'));
    const ownerId = randomUUID();
    const otherId = randomUUID();
    const principals = {
      owner: { accountId: ownerId, audience: 'MARKETPLACE' },
      other: { accountId: otherId, audience: 'MARKETPLACE' },
    };
    let unavailable = false;
    const authority = {
      async authenticate(req) {
        if (unavailable) throw new Error('TEST_AUTH_OUTAGE');
        const principal = principals[req.headers.authorization];
        if (!principal) throw new UnauthorizedException();
        return principal;
      },
      async requireEligibilityRead(req) {
        if (req.headers.authorization !== 'service') throw new ForbiddenException();
      },
    };
    app = await NestFactory.create(UserHttpModule.withOptions({ pool, authority }),
      { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const endpoint = (await app.getUrl()) + '/internal/v1/users';
    const call = async (path, method = 'GET', body, auth = 'owner') => {
      const response = await fetch(endpoint + path, {
        method, headers: { Authorization: auth, 'Content-Type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const data = await response.json();
      return { status: response.status, data, cache: response.headers.get('cache-control') };
    };
    const draft = { expectedRevision: 0, displayName: ' Asha ', biography: 'Designer',
      state: 'ACTIVE', discoverable: false };
    assert.equal((await call('/me/profiles/WORKER')).status, 404);
    assert.equal((await call('/me/profiles/WORKER', 'PUT', draft, 'missing')).status, 401);
    const creation = await Promise.all([
      call('/me/profiles/WORKER', 'PUT', draft), call('/me/profiles/WORKER', 'PUT', draft),
    ]);
    assert.deepEqual(creation.map(r => r.status).sort(), [200, 409]);
    const profile = creation.find(r => r.status === 200).data;
    assert.equal(profile.accountId, ownerId);
    assert.equal(profile.displayName, 'Asha');
    assert.equal(profile.revision, 1);
    assert.equal((await call('/me/profiles/WORKER', 'GET', undefined, 'other')).status, 404);
    assert.equal((await call('/me/profiles/WORKER', 'PUT', { ...draft, accountId: otherId })).status, 400);
    assert.equal((await call('/profiles/' + ownerId + '/WORKER')).status, 404);
    assert.equal((await call('/profiles/' + randomUUID() + '/WORKER')).status, 404);
    const check = (accountId, kind = 'WORKER', auth = 'service') =>
      call('/eligibility', 'POST', { accountId, kind }, auth);
    assert.equal((await check(ownerId, 'WORKER', 'owner')).status, 403);
    assert.deepEqual((await check(ownerId)).data, {
      accountId: ownerId, kind: 'WORKER', eligible: true, revision: 1,
    });
    assert.equal((await check(otherId)).data.eligible, false);
    assert.equal((await check(ownerId, 'PUBLISHER')).data.eligible, false);

    const changes = await Promise.all([
      call('/me/profiles/WORKER', 'PUT', { ...draft, expectedRevision: 1, discoverable: true }),
      call('/me/profiles/WORKER', 'PUT', { ...draft, expectedRevision: 1, discoverable: true }),
    ]);
    assert.deepEqual(changes.map(r => r.status).sort(), [200, 409]);
    const visible = await call('/profiles/' + ownerId + '/WORKER');
    assert.equal(visible.status, 200);
    assert.equal(visible.cache, 'no-store');
    assert.deepEqual(visible.data, { displayName: 'Asha', biography: 'Designer', kind: 'WORKER', revision: 2 });
    assert.equal((await call('/me/profiles/WORKER', 'PUT', {
      ...draft, expectedRevision: 2, state: 'WITHDRAWN', discoverable: true,
    })).status, 400);
    const withdrawn = await call('/me/profiles/WORKER', 'PUT', {
      ...draft, expectedRevision: 2, state: 'WITHDRAWN',
    });
    assert.equal(withdrawn.data.revision, 3);
    assert.equal((await call('/profiles/' + ownerId + '/WORKER')).status, 404);
    assert.equal((await check(ownerId)).data.eligible, false);
    assert.equal((await call('/me/profiles/PUBLISHER', 'PUT', draft)).status, 200);
    assert.equal((await check(ownerId, 'PUBLISHER')).data.eligible, true);
    assert.equal((await check(ownerId)).data.eligible, false);
    assert.equal((await call('/me/profiles/WORKER', 'PUT', {
      ...draft, expectedRevision: 3, displayName: '\ud800',
    })).status, 400);
    unavailable = true;
    const failure = await call('/me/profiles/PUBLISHER');
    assert.equal(failure.status, 503);
    assert.equal(failure.data.code, 'AUTH_UNAVAILABLE');
    const broken = new Profiles({ query: async () => { throw new Error('private storage details'); } });
    await assert.rejects(() => broken.eligibility(ownerId, 'WORKER'),
      error => error.getStatus() === 503 && error.getResponse().code === 'USER_UNAVAILABLE');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM user_profile')).rows[0].n, 2);
  } finally {
    await app?.close();
    await pool.end();
  }
});
