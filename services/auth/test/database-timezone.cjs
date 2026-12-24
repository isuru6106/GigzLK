// Explicit disposable-PG integration: run after native Auth migrations/build.
// The database/cluster default is intentionally NOT changed by this regression.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { DatabaseService } = require('../dist/database.service');
const { MarketplaceSessionService } = require('../dist/sessions/marketplace-session.service');
const { MarketplaceSessionStateService } = require('../dist/sessions/marketplace-session-state.service');
const { sessionControlFixture } = require('../scripts/session-control-fixture.cjs');

test('Auth owns UTC sessions independently of the PostgreSQL default and caller URL options', async t => {
  const original = process.env.DATABASE_URL, url = new URL(original);
  assert.equal(url.pathname, '/gigzlk_auth_ci');
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.searchParams.has('options'), false, 'baseline must not mask the database timezone');
  const expected = process.env.AUTH_TIMEZONE_TEST_EXPECTED;
  assert.ok(['Asia/Colombo', 'UTC'].includes(expected));
  const baseline = new Pool({ connectionString: original });
  try {
    assert.equal((await baseline.query('SHOW TimeZone')).rows[0].TimeZone, expected);
    for (const options of [null, '-c TimeZone=Asia/Colombo -c application_name=auth_timezone_regression']) {
      await t.test(options === null ? 'database default' : 'explicit conflicting URL option', async () => {
        const target = new URL(original);
        if (options !== null) target.searchParams.set('options', options);
        process.env.DATABASE_URL = target.href;
        const database = new DatabaseService();
        let releaseControl, accountId;
        try {
          // Hold all slots simultaneously to verify every physical connection.
          const first = await Promise.all(Array.from({ length: 5 }, () => database.pool.connect()));
          let initialIds;
          try {
            initialIds = await Promise.all(first.map(async client => {
              const row = (await client.query("SELECT pg_backend_pid() AS id, current_setting('TimeZone') AS zone, current_setting('application_name') AS application")).rows[0];
              assert.equal(row.zone, 'UTC');
              if (options !== null) assert.equal(row.application, 'auth_timezone_regression');
              return row.id;
            }));
            assert.equal(new Set(initialIds).size, 5);
          } finally { for (const client of first) client.release(); }
          const reused = await Promise.all(Array.from({ length: 5 }, () => database.pool.connect()));
          try {
            for (const client of reused) {
              const row = (await client.query("SELECT pg_backend_pid() AS id, current_setting('TimeZone') AS zone")).rows[0];
              assert.ok(initialIds.includes(row.id)); assert.equal(row.zone, 'UTC');
            }
          } finally { for (const client of reused) client.release(); }
          const replaced = await database.pool.connect();
          const oldPid = (await replaced.query('SELECT pg_backend_pid() AS id')).rows[0].id;
          replaced.release(true);
          const replacements = await Promise.all(Array.from({ length: 5 }, () => database.pool.connect()));
          try {
            const ids = [];
            for (const client of replacements) {
              const row = (await client.query("SELECT pg_backend_pid() AS id,current_setting('TimeZone') AS zone")).rows[0];
              assert.notEqual(row.id, oldPid); assert.equal(row.zone, 'UTC'); ids.push(row.id);
            }
            assert.ok(ids.some(pid => !initialIds.includes(pid)), 'a new physical connection must inherit UTC');
          } finally { for (const client of replacements) client.release(); }
          await database.checkReadiness();
          const instant = new Date(Math.floor((Date.now() - 2000) / 1000) * 1000 + 123);
          const echoed = await database.client.$queryRaw`SELECT ${instant}::timestamptz AS instant`;
          assert.equal(echoed[0].instant.toISOString(), instant.toISOString());
          releaseControl = await sessionControlFixture(database);
          const email = 'timezone-' + randomUUID() + '@example.invalid';
          const account = await database.client.account.create({ data: {
            email, emailNormalized: email, passwordHash: 'TEST_ONLY_NOT_A_CREDENTIAL',
            status: 'ACTIVE', emailVerifiedAt: instant,
          } });
          accountId = account.id;
          const session = await new MarketplaceSessionService(database).createForAccount(accountId, instant, 1, 1);
          const saved = await database.client.authSession.findUniqueOrThrow({ where: { id: session.sessionId } });
          const expiry = new Date(instant.getTime() + 7 * 24 * 60 * 60 * 1000);
          assert.equal(saved.authenticatedAt.toISOString(), instant.toISOString());
          assert.equal(saved.expiresAt.toISOString(), expiry.toISOString());
          assert.equal(session.sessionExpiresAt.toISOString(), expiry.toISOString());
          assert.equal(account.emailVerifiedAt.toISOString(), instant.toISOString());
          const persisted = (await baseline.query('SELECT extract(epoch FROM "authenticatedAt")*1000 AS auth_ms,extract(epoch FROM "expiresAt")*1000 AS expires_ms FROM "AuthSession" WHERE id=$1', [session.sessionId])).rows[0];
          assert.equal(Number(persisted.auth_ms), instant.getTime());
          assert.equal(Number(persisted.expires_ms), expiry.getTime());
          const now = Math.floor(Date.now() / 1000);
          const proof = { sub: accountId, sid: session.sessionId, aud: 'marketplace', iat: now, exp: now + 300, auth_time: Math.floor(instant.getTime() / 1000) };
          const state = new MarketplaceSessionStateService(database);
          assert.equal((await state.checkVerifiedClaims(proof)).sessionExpiresAt.toISOString(), expiry.toISOString());
          const invalid = error => error.getStatus() === 401 && error.getResponse().code === 'SESSION_INVALID';
          await assert.rejects(() => state.checkVerifiedClaims({ ...proof, auth_time: proof.auth_time + 1 }), invalid);
          await database.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: new Date() } });
          await assert.rejects(() => state.checkVerifiedClaims(proof), invalid);
          const past = new Date(Date.now() - 1000);
          await database.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: null, expiresAt: past } });
          assert.equal((await database.client.authSession.findUniqueOrThrow({ where: { id: session.sessionId } })).expiresAt.toISOString(), past.toISOString());
          await assert.rejects(() => state.checkVerifiedClaims(proof), invalid);
        } finally {
          if (accountId) { await database.client.authSession.deleteMany({ where: { accountId } }); await database.client.account.deleteMany({ where: { id: accountId } }); }
          if (releaseControl) await releaseControl();
          await database.onModuleDestroy();
        }
      });
    }
    assert.equal((await baseline.query('SHOW TimeZone')).rows[0].TimeZone, expected, 'test must leave the database timezone unchanged');
  } finally { process.env.DATABASE_URL = original; await baseline.end(); }
});
