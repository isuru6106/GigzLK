const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { ForbiddenException, UnauthorizedException } = require('@nestjs/common');
const { UserHttpModule } = require('../../user/dist/user-http.module');
const { Profiles } = require('../../user/dist/profiles');
const { UserProfileWriteAuthority } = require('../dist/user-profile-write-authority');

test('Marketplace eligibility observes User profile withdrawal through HTTP and PostgreSQL', async () => {
  assert.equal(new URL(process.env.USER_TEST_DATABASE_URL).pathname, '/gigzlk_user_test');
  const pool = new Pool({ connectionString: process.env.USER_TEST_DATABASE_URL });
  let app;
  try {
    await pool.query(readFileSync('../user/migrations/001_profiles.sql', 'utf8'));
    const profiles = new Profiles(pool);
    const principal = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const state = { expectedRevision: 0, displayName: 'Test', biography: '',
      state: 'ACTIVE', discoverable: false };
    app = await NestFactory.create(UserHttpModule.withOptions({
      pool,
      authority: {
        async authenticate() { throw new UnauthorizedException(); },
        async requireEligibilityRead(req) {
          if (req.headers.authorization !== 'Bearer fixture.service.assertion') throw new ForbiddenException();
        },
      },
    }), { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const authority = new UserProfileWriteAuthority(
      (await app.getUrl()) + '/internal/v1/users/eligibility',
      async () => 'fixture.service.assertion',
    );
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
  } finally {
    await app?.close();
    await pool.end();
  }
});
