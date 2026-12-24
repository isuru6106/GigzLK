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
  const original = process.env.DATABASE_URL, originalPgOptions = process.env.PGOPTIONS, url = new URL(original);
  delete process.env.PGOPTIONS;
  assert.equal(url.pathname, '/gigzlk_auth_ci');
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.searchParams.has('options'), false, 'baseline must not mask the database timezone');
  const expected = process.env.AUTH_TIMEZONE_TEST_EXPECTED;
  assert.ok(['Asia/Colombo', 'UTC'].includes(expected));
  const baseline = new Pool({ connectionString: original });
  try {
    assert.equal((await baseline.query('SHOW TimeZone')).rows[0].TimeZone, expected);
    const scenarios = [
      { name: 'database default', options: [], pgOptions: undefined, application: '' },
      { name: 'single URL options override environment and conflicting timezone', options: ['-c TimeZone=Asia/Colombo -c application_name=url_single -c search_path=public'], pgOptions: '-c application_name=ignored_environment -c search_path=pg_catalog', application: 'url_single' },
      { name: 'last duplicate URL options wins without dropping search_path', options: ['-c application_name=ignored_first -c search_path=pg_catalog', '-c TimeZone=Asia/Colombo -c application_name=url_last -c search_path=public'], pgOptions: '-c application_name=ignored_environment', application: 'url_last' },
      { name: 'empty last URL options falls back to PGOPTIONS like pg', options: ['-c application_name=ignored_first', ''], pgOptions: '-c application_name=empty_options -c search_path=public', application: 'empty_options' },
      { name: 'trimmed PGOPTIONS survives when URL has no options', options: [], pgOptions: '  -c TimeZone=Asia/Colombo -c application_name=environment_options -c search_path=public  ', application: 'environment_options' },
    ];
    for (const scenario of scenarios) {
      await t.test(scenario.name, async () => {
        const target = new URL(original);
        for (const option of scenario.options) target.searchParams.append('options', option);
        if (scenario.pgOptions === undefined) delete process.env.PGOPTIONS;
        else process.env.PGOPTIONS = scenario.pgOptions;
        process.env.DATABASE_URL = target.href;
        const database = new DatabaseService();
        let releaseControl, accountId;
        try {
          // Hold all slots simultaneously to verify every physical connection.
          const first = await Promise.all(Array.from({ length: 5 }, () => database.pool.connect()));
          let initialIds;
          try {
            initialIds = await Promise.all(first.map(async client => {
              const row = (await client.query("SELECT pg_backend_pid() AS id, current_setting('TimeZone') AS zone, current_setting('application_name') AS application, current_setting('search_path') AS search_path")).rows[0];
              assert.equal(row.zone, 'UTC');
              if (scenario.application) { assert.equal(row.application, scenario.application); assert.equal(row.search_path, 'public'); }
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
          delete process.env.PGOPTIONS;
        }
      });
    }
    assert.equal((await baseline.query('SHOW TimeZone')).rows[0].TimeZone, expected, 'test must leave the database timezone unchanged');
  } finally { process.env.DATABASE_URL = original; if (originalPgOptions === undefined) delete process.env.PGOPTIONS; else process.env.PGOPTIONS = originalPgOptions; await baseline.end(); }
});
