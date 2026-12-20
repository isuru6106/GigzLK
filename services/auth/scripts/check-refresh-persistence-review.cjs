// Isolated validation of candidate SQL, NOT production refresh orchestration.
// Always creates its own container; never accepts an external database URL.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { promisify } = require('node:util');
const { Pool } = require('pg');
const exec = promisify(execFile);
const root = resolve(__dirname, '..');
const sqlFile = resolve(root, '../../docs/api/auth-refresh-persistence-review-v1.sql');
const container = 'gigzlk-refresh-review-' + randomUUID();
const caller = 'urn:gigzlk:test:refresh-review';
const epoch = randomUUID(), namespace = randomUUID();
let pool, database, started = false, stage = 'startup', groups = 0;

async function command(file, args, options = {}) {
  return exec(file, args, { cwd: root, timeout: 120_000, maxBuffer: 2_000_000, ...options });
}
async function check(name, run) {
  stage = name;
  await run();
  groups++;
  console.log('PASS: ' + name);
}
async function transaction(run) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const value = await run(c);
    await c.query('COMMIT');
    return value;
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  } finally { c.release(); }
}
async function rejected(c, code, run) {
  await c.query('SAVEPOINT negative_case');
  try { await assert.rejects(run, error => error.code === code); }
  finally { await c.query('ROLLBACK TO SAVEPOINT negative_case'); }
}
async function fixture(c, { generation = 0, expired = false, terminal = false, withoutFamily = false } = {}) {
  const f = { account: randomUUID(), attempt: randomUUID(), session: randomUUID(),
    reservation: randomUUID(), family: randomUUID(), source: randomUUID(), context: randomUUID(),
    operation: randomUUID(), generation, expires: new Date(Date.now() + (expired ? -1 : 1) * 86_400_000),
    created: new Date(Date.now() - 10 * 86_400_000) };
  await c.query(`INSERT INTO "Account" (id,email,"emailNormalized","passwordHash",status,"emailVerifiedAt","updatedAt")
    VALUES ($1,$2,$2,'synthetic-not-a-password','ACTIVE',now(),now())`, [f.account, f.account + '@example.test']);
  await c.query(`INSERT INTO "AuthAdmissionReservation"
    (id,"namespaceId","attemptComponent","callerIssuer",audience,operation,"contextBinding","authorizationHash",
     state,"createdAt","authorizationExpiresAt","issuanceExpiresAt","recoveryExpiresAt","consumedAt","cancelledAt","reconciliationPending")
    VALUES ($1,$2,$3,$4,'MARKETPLACE','/internal/v1/auth/login',$5,$6,$7,$8,$8::timestamptz+interval '5 minutes',
      $8::timestamptz+interval '5 minutes',$8::timestamptz+interval '24 hours',$8,$9,false)`,
  [f.reservation, namespace, randomUUID(), caller, f.context, randomBytes(32).toString('hex'),
    terminal ? 'CANCELLED' : 'CONSUMED', f.created, terminal ? f.created : null]);
  await c.query(`INSERT INTO "AuthLoginAttempt" (id,"reservationId","callerIssuer",audience,"contextBinding",state,
    "admittedAt","issuanceExpiresAt","recoveryExpiresAt","cancelledAt")
    VALUES ($1,$2,$3,'MARKETPLACE',$4,$5,$6,$6::timestamptz+interval '5 minutes',
      $6::timestamptz+interval '24 hours',$7)`,
  [f.attempt, f.reservation, caller, f.context, terminal ? 'CANCELLED' : 'COMMITTED', f.created, terminal ? f.created : null]);
  await c.query(`INSERT INTO "AuthSession" (id,"accountId",audience,"loginAttemptId","authenticatedAt","createdAt","expiresAt")
    VALUES ($1,$2,'MARKETPLACE',$3,$4,$4,$5)`, [f.session, f.account, f.attempt, f.created, f.expires]);
  if (withoutFamily) return f;
  await c.query(`INSERT INTO auth_refresh_family (id,session_id,account_id,attempt_id,audience,caller_issuer,
    context_binding,issued_credential_version,current_generation,created_at,expires_at)
    VALUES ($1,$2,$3,$4,'MARKETPLACE',$5,$6,1,$7,$8,$9)`,
  [f.family, f.session, f.account, f.attempt, caller, f.context, generation, f.created, f.expires]);
  await credential(c, f, f.source, generation);
  return f;
}
async function credential(c, f, id, generation, digest = randomBytes(32).toString('hex'), expiry = f.expires) {
  await c.query(`INSERT INTO auth_refresh_credential (id,family_id,generation,digest_version,digest,created_at,expires_at)
    VALUES ($1,$2,$3,'gr1-sha256-v1',$4,$5,$6)`, [id, f.family, generation, digest, f.created, expiry]);
}
async function lock(c, f) {
  const control = await c.query(`SELECT enabled FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
  if (!control.rows[0]?.enabled) throw Object.assign(new Error('control unavailable'), { code: 'AUTH_UNAVAILABLE' });
  for (const [table, id] of [['AuthLoginAttempt', f.attempt], ['Account', f.account], ['AuthSession', f.session],
    ['auth_refresh_family', f.family], ['auth_refresh_credential', f.source]]) {
    // Table names are fixed harness constants, never request input.
    await c.query(`SELECT id FROM "${table}" WHERE id=$1 FOR UPDATE`, [id]);
  }
}
async function rotate(c, f, operation = f.operation, digest) {
  // Synthetic transaction implementation of candidate invariants, not an Auth route.
  await lock(c, f);
  const prior = await c.query(`SELECT * FROM auth_refresh_operation WHERE caller_issuer=$1 AND operation_id=$2 FOR UPDATE`, [caller, operation]);
  if (prior.rows[0]) {
    assert.equal(prior.rows[0].family_id, f.family);
    assert.equal(prior.rows[0].source_credential_id, f.source);
    assert.equal(prior.rows[0].context_binding, f.context);
    return { duplicate: true, operation };
  }
  const state = (await c.query(`SELECT s."revokedAt" AS session_revoked, a."credentialVersion" AS version,
    a.status, f.revoked_at, f.current_generation, f.issued_credential_version,
    f.expires_at > clock_timestamp() AS unexpired, h.consumed_at
    FROM auth_refresh_family f JOIN "AuthSession" s ON s.id=f.session_id
    JOIN "Account" a ON a.id=f.account_id JOIN auth_refresh_credential h ON h.id=$2 WHERE f.id=$1`, [f.family, f.source])).rows[0];
  if (!state || state.session_revoked || state.revoked_at || state.consumed_at ||
    !state.unexpired || state.status !== 'ACTIVE' || state.version !== state.issued_credential_version ||
    state.current_generation !== f.generation || f.generation === 2147483647) {
    throw Object.assign(new Error('rotation denied'), { code: 'ROTATION_DENIED' });
  }
  const successor = randomUUID();
  await credential(c, f, successor, f.generation + 1, digest);
  await c.query('UPDATE auth_refresh_credential SET consumed_at=clock_timestamp(),successor_id=$2 WHERE id=$1', [f.source, successor]);
  await c.query('UPDATE auth_refresh_family SET current_generation=current_generation+1 WHERE id=$1', [f.family]);
  await c.query(`INSERT INTO auth_refresh_operation (caller_issuer,operation_id,audience,context_binding,session_id,family_id,
    source_credential_id,source_generation,target_generation,successor_credential_id,outcome,committed_at)
    VALUES ($1,$2,'MARKETPLACE',$3,$4,$5,$6,$7,$7::integer+1,$8,'COMMITTED',clock_timestamp())`,
  [caller, operation, f.context, f.session, f.family, f.source, f.generation, successor]);
  return { duplicate: false, operation };
}
async function revoke(c, f, passwordChange = false) {
  await lock(c, f);
  if (passwordChange) await c.query('UPDATE "Account" SET "credentialVersion"="credentialVersion"+1 WHERE id=$1', [f.account]);
  await c.query('UPDATE "AuthSession" SET "revokedAt"=COALESCE("revokedAt",clock_timestamp()) WHERE id=$1', [f.session]);
  await c.query('UPDATE auth_refresh_family SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1', [f.family]);
}
async function outcome(c, f, { allowed = true } = {}) {
  // Synthetic disclosure grant; post-expiry worker grants remain unimplemented.
  if (!allowed) return { state: 'UNRESOLVED' };
  const found = (await c.query('SELECT * FROM auth_refresh_operation WHERE caller_issuer=$1 AND operation_id=$2', [caller, f.operation])).rows[0];
  if (!found) return { state: 'UNRESOLVED' };
  assert.equal(found.context_binding, f.context);
  await lock(c, f);
  const row = (await c.query(`SELECT o.outcome, s."revokedAt" IS NOT NULL AS revoked,
    s."expiresAt" <= clock_timestamp() AS expired FROM auth_refresh_operation o
    JOIN "AuthSession" s ON s.id=o.session_id WHERE o.caller_issuer=$1 AND o.operation_id=$2 FOR UPDATE OF o`, [caller, f.operation])).rows[0];
  assert.ok(row);
  return row;
}
async function blocked(waiter, blocker, pending) {
  // Explicit proof of actual blocking, not sleep-based inference.
  const deadline = Date.now() + 4000;
  let seen;
  while (Date.now() < deadline) {
    const result = await pool.query(`SELECT wait_event_type FROM pg_stat_activity
      WHERE pid=$1 AND $2::integer = ANY(pg_blocking_pids(pid))`, [waiter.processID, blocker.processID]);
    if (result.rows[0]?.wait_event_type === 'Lock') { seen = true; break; }
    await delay(20);
  }
  assert.ok(seen, 'Expected database blocking relationship was not observed');
  const locks = await pool.query('SELECT count(*)::int AS n FROM pg_locks WHERE pid=$1 AND NOT granted', [waiter.processID]);
  assert.ok(locks.rows[0].n > 0);
  return pending;
}
async function race(first, second, f) {
  const a = await pool.connect(), b = await pool.connect();
  try {
    await a.query('BEGIN'); await b.query('BEGIN');
    await first(a, f);
    const waiting = second(b, f).then(value => ({ value }), error => ({ error }));
    // Do not await the operation until the blocking transaction commits.
    await blocked(b, a, undefined);
    await a.query('COMMIT');
    const result = await waiting;
    if (result.error) await b.query('ROLLBACK'); else await b.query('COMMIT');
    return result;
  } finally {
    await a.query('ROLLBACK'); await b.query('ROLLBACK'); a.release(); b.release();
  }
}

async function main() {
  let env;
  try {
    await command('docker', ['run', '--detach', '--rm', '--name', container,
      '--publish', '127.0.0.1::5432', '--env', 'POSTGRES_USER=review', '--env',
      'POSTGRES_PASSWORD=' + (env = randomBytes(24).toString('hex')), '--env',
      'POSTGRES_DB=gigzlk_auth_refresh_review', 'postgres:17-bookworm']);
    started = true;
    const port = (await command('docker', ['port', container, '5432/tcp'])).stdout.trim();
    assert.match(port, /^127\.0\.0\.1:\d+$/);
    const url = `postgresql://review:${env}@${port}/gigzlk_auth_refresh_review`;
    env = { ...process.env, DATABASE_URL: url };
    pool = new Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 1000,
      options: '-c statement_timeout=10000 -c lock_timeout=6000' });
    pool.on('error', () => {});
    for (let i = 0; ; i++) {
      try { await pool.query('SELECT 1'); break; }
      catch { if (i >= 40) throw new Error('Database startup failed'); await delay(100); }
    }
    await check('actual Prisma base migrations and fresh schema history', async () => {
      await command(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { env });
      const migrations = readdirSync(resolve(root, 'prisma/migrations')).filter(x => /^\d/.test(x)).sort();
      const rows = (await pool.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name')).rows;
      assert.deepEqual(rows.map(x => x.migration_name), migrations);
    });
    const originalSql = readFileSync(sqlFile, 'utf8');
    assert.match(originalSql, /\bBEGIN;\s/); assert.match(originalSql, /\bROLLBACK;\s*$/);
    const candidate = originalSql.replace(/^BEGIN;\r?$/m, '').replace(/^ROLLBACK;\s*$/m, '');
    console.log('Candidate SQL SHA-256: ' + createHash('sha256').update(originalSql).digest('hex'));
    await check('candidate DDL executes and rollback leaves no review tables', async () => {
      const c = await pool.connect();
      try { await c.query('BEGIN'); await c.query(candidate); await c.query('ROLLBACK'); }
      finally { c.release(); }
      assert.equal((await pool.query("SELECT to_regclass('auth_refresh_family') AS t")).rows[0].t, null);
    });
    await transaction(c => c.query(candidate));
    await pool.query(`INSERT INTO "AuthAdmissionControl" (id,epoch,enabled,"activeHour","closedThroughHour","updatedAt")
      VALUES ('admission',$1,true,floor(extract(epoch FROM clock_timestamp())/3600)::bigint,
      floor(extract(epoch FROM clock_timestamp())/3600)::bigint-1,now())`, [epoch]);
    await pool.query(`INSERT INTO "AuthAdmissionNamespace" (id,epoch,hour,"openedAt","closedAt")
      VALUES ($1,$2,0,now()-interval '11 days',now()-interval '10 days')`, [namespace, epoch]);

    await check('real binding/expiry/digest/generation constraints and immutable history', async () => {
      await transaction(async c => {
        const f = await fixture(c);
        await c.query('SET CONSTRAINTS ALL IMMEDIATE');
        await c.query('SET CONSTRAINTS ALL DEFERRED');
        for (const offset of [-1000, 1000]) await rejected(c, '23503', () => credential(c, f, randomUUID(), 1,
          randomBytes(32).toString('hex'), new Date(f.expires.getTime() + offset)));
        await rejected(c, '23514', () => credential(c, f, randomUUID(), 1, 'A'.repeat(64)));
        await rejected(c, '23514', () => credential(c, f, randomUUID(), -1));
        await rejected(c, 'P0001', () => c.query('UPDATE auth_refresh_family SET session_id=$2 WHERE id=$1', [f.family, randomUUID()]));
        await rejected(c, '23503', () => c.query(`INSERT INTO auth_refresh_family
          SELECT $2::uuid,$3::uuid,account_id,attempt_id,audience,caller_issuer,context_binding,
          issued_credential_version,current_generation,created_at,expires_at,revoked_at
          FROM auth_refresh_family WHERE id=$1`, [f.family, randomUUID(), randomUUID()]));
      });
    });
    await check('deferred current-generation failure at actual COMMIT rolls back all writes', async () => {
      const before = (await pool.query('SELECT count(*)::int AS n FROM auth_refresh_family')).rows[0].n;
      await assert.rejects(() => transaction(async c => {
        const f = await fixture(c);
        await c.query('UPDATE auth_refresh_family SET current_generation=1 WHERE id=$1', [f.family]);
      }), error => error.code === '23503');
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM auth_refresh_family')).rows[0].n, before);
    });
    await check('committed rotation, exact duplicate metadata and changed-binding rejection', async () => {
      const f = await transaction(c => fixture(c));
      await transaction(c => rotate(c, f));
      assert.equal((await transaction(c => rotate(c, f))).duplicate, true);
      await assert.rejects(() => transaction(c => rotate(c, { ...f, context: randomUUID() })));
      await transaction(async c => {
        await rejected(c, 'P0001', () => c.query('UPDATE auth_refresh_operation SET context_binding=$2 WHERE operation_id=$1', [f.operation, randomUUID()]));
        await rejected(c, 'P0001', () => c.query('DELETE FROM auth_refresh_operation WHERE operation_id=$1', [f.operation]));
        await rejected(c, 'P0001', () => c.query('UPDATE auth_refresh_credential SET digest=$2 WHERE id=$1', [f.source, randomBytes(32).toString('hex')]));
      });
      await assert.rejects(() => transaction(c => rotate(c, f, randomUUID())), error => error.code === 'ROTATION_DENIED');
    });
    await check('deferred missing-operation and cross-family successor rejection', async () => {
      await assert.rejects(() => transaction(async c => {
        const f = await fixture(c); const next = randomUUID();
        await credential(c, f, next, 1);
        await c.query('UPDATE auth_refresh_credential SET consumed_at=now(),successor_id=$2 WHERE id=$1', [f.source, next]);
      }), error => error.code === '23503');
      await assert.rejects(() => transaction(async c => {
        const f = await fixture(c), other = await fixture(c);
        await c.query('UPDATE auth_refresh_credential SET consumed_at=now(),successor_id=$2 WHERE id=$1', [f.source, other.source]);
      }), error => error.code === '23503');
    });
    await check('expired historical outcome uses metadata authority, not active-source eligibility', async () => {
      const f = await transaction(async c => {
        const f = await fixture(c, { expired: true });
        const successor = randomUUID(), stamp = new Date(f.expires.getTime() - 1000);
        // Seed historical state explicitly; this is not issuance while expired.
        await credential(c, f, successor, 1);
        await c.query('UPDATE auth_refresh_credential SET consumed_at=$2,successor_id=$3 WHERE id=$1', [f.source, stamp, successor]);
        await c.query('UPDATE auth_refresh_family SET current_generation=1 WHERE id=$1', [f.family]);
        await c.query(`INSERT INTO auth_refresh_operation VALUES
          ($1,$2,'MARKETPLACE',$3,$4,$5,$6,0,1,$7,'COMMITTED',$8)`,
        [caller, f.operation, f.context, f.session, f.family, f.source, successor, stamp]);
        return f;
      });
      const result = await transaction(c => outcome(c, f));
      assert.equal(result.outcome, 'COMMITTED'); assert.equal(result.expired, true);
      assert.equal((await transaction(c => outcome(c, f, { allowed: false }))).state, 'UNRESOLVED');
      const other = await transaction(c => fixture(c));
      await assert.rejects(() => transaction(c => rotate(c, other, f.operation)));
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM auth_refresh_operation WHERE family_id=$1', [other.family])).rows[0].n, 0);
    });
    await check('generation exhaustion preserves authorized metadata and revocation', async () => {
      const f = await transaction(c => fixture(c, { generation: 2147483646 }));
      await transaction(c => rotate(c, f));
      const successor = (await pool.query('SELECT successor_id FROM auth_refresh_credential WHERE id=$1', [f.source])).rows[0].successor_id;
      await assert.rejects(() => transaction(c => rotate(c, { ...f, source: successor, generation: 2147483647 }, randomUUID())),
        error => error.code === 'ROTATION_DENIED');
      await transaction(c => revoke(c, f));
      assert.equal((await transaction(c => outcome(c, f))).outcome, 'COMMITTED');
      assert.equal((await transaction(c => outcome(c, f))).revoked, true);
    });
    await check('duplicate rotations serialize with observed C lock wait and one operation', async () => {
      const f = await transaction(c => fixture(c));
      const result = await race(rotate, rotate, f);
      assert.equal(result.value.duplicate, true);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM auth_refresh_operation WHERE family_id=$1', [f.family])).rows[0].n, 1);
    });
    await check('revocation and password-change competing commit orders', async () => {
      for (const change of [false, true]) {
        const first = await transaction(c => fixture(c));
        const denied = await race((c, f) => revoke(c, f, change), rotate, first);
        assert.equal(denied.error?.code, 'ROTATION_DENIED');
        const second = await transaction(c => fixture(c));
        const revoked = await race(rotate, (c, f) => revoke(c, f, change), second);
        assert.equal(revoked.error, undefined);
        assert.equal((await transaction(c => outcome(c, second))).revoked, true);
      }
    });
    await check('unique digest conflict waits for competing transaction then rejects', async () => {
      const a = await pool.connect(), b = await pool.connect();
      try {
        const f = await transaction(c => fixture(c)), g = await transaction(c => fixture(c));
        await a.query('BEGIN'); await b.query('BEGIN');
        const digest = randomBytes(32).toString('hex');
        await credential(a, f, randomUUID(), 1, digest);
        const pending = credential(b, g, randomUUID(), 1, digest).then(() => null, error => error);
        await blocked(b, a); await a.query('COMMIT');
        assert.equal((await pending).code, '23505');
      } finally { await a.query('ROLLBACK'); await b.query('ROLLBACK'); a.release(); b.release(); }
    });
    await check('deferred family FK check produces an observed transaction wait', async () => {
      const f = await transaction(c => fixture(c));
      const next = randomUUID();
      await transaction(c => credential(c, f, next, 1));
      const a = await pool.connect(), b = await pool.connect();
      try {
        await a.query('BEGIN'); await b.query('BEGIN');
        // Hold a committed referenced row, so the deferred FK's key-share check
        // must wait. An uncommitted invisible row may instead fail immediately.
        await a.query('SELECT id FROM auth_refresh_credential WHERE id=$1 FOR UPDATE', [next]);
        await b.query('UPDATE auth_refresh_family SET current_generation=1 WHERE id=$1', [f.family]);
        const pending = b.query('COMMIT').then(() => null, error => error);
        await blocked(b, a); await a.query('COMMIT'); assert.equal(await pending, null);
      } finally { await a.query('ROLLBACK'); await b.query('ROLLBACK'); a.release(); b.release(); }
    });
    await check('disabled control preserves identity and recovery resumes after explicit reenable', async () => {
      const f = await transaction(c => fixture(c)); await transaction(c => rotate(c, f));
      await pool.query(`UPDATE "AuthAdmissionControl" SET enabled=false WHERE id='admission'`);
      await assert.rejects(() => transaction(c => outcome(c, f)), error => error.code === 'AUTH_UNAVAILABLE');
      assert.equal((await transaction(c => outcome(c, f, { allowed: false }))).state, 'UNRESOLVED');
      await pool.query(`UPDATE "AuthAdmissionControl" SET enabled=true WHERE id='admission'`);
      assert.equal((await transaction(c => outcome(c, f))).outcome, 'COMMITTED');
      assert.equal((await transaction(c => outcome(c, { ...f, operation: randomUUID() }))).state, 'UNRESOLVED');
    });
    await check('raw history deletion and account/session/attempt deletion remain blocked', async () => {
      const f = await transaction(c => fixture(c));
      await transaction(async c => {
        for (const table of ['auth_refresh_family', 'auth_refresh_credential']) {
          await rejected(c, 'P0001', () => c.query(`DELETE FROM ${table} WHERE id=$1`, [table.endsWith('family') ? f.family : f.source]));
        }
        for (const [table, id] of [['AuthSession', f.session], ['AuthLoginAttempt', f.attempt], ['Account', f.account]]) {
          await rejected(c, '23503', () => c.query(`DELETE FROM "${table}" WHERE id=$1`, [id]));
        }
      });
    });
    await check('real cleanup and authoritative session checker against candidate schema', async () => {
      await command(process.execPath, ['node_modules/prisma/build/index.js', 'generate'], { env });
      await command(process.execPath, ['node_modules/@nestjs/cli/bin/nest.js', 'build'], { env });
      process.env.DATABASE_URL = url;
      const { DatabaseService } = require('../dist/database.service.js');
      const { AuthAdmissionCleanupService } = require('../dist/sessions/auth-admission-cleanup.service.js');
      const { MarketplaceSessionStateService } = require('../dist/sessions/marketplace-session-state.service.js');
      database = new DatabaseService();
      const f = await transaction(c => fixture(c, { terminal: true, expired: true }));
      await new AuthAdmissionCleanupService(database).runBatch();
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM "AuthAdmissionReservation" WHERE id=$1', [f.reservation])).rows[0].n, 1);
      const active = await transaction(c => fixture(c));
      const now = Math.floor(Date.now() / 1000);
      const proof = { sub: active.account, sid: active.session, aud: 'marketplace', iat: now, exp: now + 60,
        auth_time: Math.floor(active.created.getTime() / 1000) };
      const checker = new MarketplaceSessionStateService(database);
      assert.equal((await checker.checkVerifiedClaims(proof)).status, 'ACTIVE');
      await transaction(c => revoke(c, active, true));
      await assert.rejects(() => checker.checkVerifiedClaims(proof), error => error.getResponse().code === 'SESSION_INVALID');
    });
    await check('actual cleanup holds reservation while waiting for attempt deletion', async () => {
      const { AuthAdmissionCleanupService } = require('../dist/sessions/auth-admission-cleanup.service.js');
      const f = await transaction(async c => {
        const f = await fixture(c, { terminal: true, expired: true, withoutFamily: true });
        await c.query('DELETE FROM "AuthSession" WHERE id=$1', [f.session]);
        return f;
      });
      const a = await pool.connect(), b = await pool.connect();
      let cleanup, reservationRead;
      try {
        await a.query('BEGIN'); await b.query('BEGIN');
        await a.query('SELECT id FROM "AuthLoginAttempt" WHERE id=$1 FOR UPDATE', [f.attempt]);
        cleanup = new AuthAdmissionCleanupService(database).runBatch().then(value => ({ value }), error => ({ error }));
        let waiter;
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          waiter = (await pool.query(`SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock'
            AND $1::integer=ANY(pg_blocking_pids(pid)) AND query LIKE '%DELETE%AuthLoginAttempt%'`, [a.processID])).rows[0];
          if (waiter) break;
          await delay(20);
        }
        assert.ok(waiter, 'Real cleanup did not wait on the attempt');
        reservationRead = b.query('SELECT id FROM "AuthAdmissionReservation" WHERE id=$1 FOR UPDATE', [f.reservation])
          .then(value => ({ value }), error => ({ error }));
        await blocked(b, { processID: waiter.pid });
        await a.query('COMMIT');
        const result = await cleanup; assert.equal(result.error, undefined);
        assert.ok(result.value.deletedAttempts >= 1); assert.ok(result.value.deletedReservations >= 1);
        const read = await reservationRead; assert.equal(read.error, undefined); assert.equal(read.value.rows.length, 0);
      } finally {
        await a.query('ROLLBACK'); await b.query('ROLLBACK');
        a.release(); b.release();
        if (cleanup) await cleanup;
        if (reservationRead) await reservationRead;
      }
    });
    await check('all four actual legacy writer paths wait on control before resources', async () => {
      const { MarketplaceSessionService } = require('../dist/sessions/marketplace-session.service.js');
      const { AttemptSessionService } = require('../dist/sessions/attempt-session.service.js');
      const { AuthSessionRecoveryService } = require('../dist/sessions/auth-session-recovery.service.js');
      const calls = [];
      for (const name of ['account', 'attempt', 'cancel', 'revoke']) {
        const f = await transaction(c => fixture(c, { withoutFamily: true }));
        const authority = { callerIssuer: caller, audience: 'MARKETPLACE', contextBinding: f.context };
        const recovery = new AuthSessionRecoveryService(database);
        let run;
        if (name === 'account') run = () => new MarketplaceSessionService(database).createForAccount(f.account, new Date(), 1, 1);
        if (name === 'attempt') {
          const attempt = randomUUID();
          await pool.query(`INSERT INTO "AuthLoginAttempt" (id,"callerIssuer",audience,"contextBinding","issuanceExpiresAt","recoveryExpiresAt")
            VALUES ($1,$2,'MARKETPLACE',$3,now()+interval '5 minutes',now()+interval '24 hours')`, [attempt, caller, f.context]);
          run = () => new AttemptSessionService(database).createForAttempt(authority, attempt,
            { accountId: f.account, credentialVersion: 1, marketplaceAuthGeneration: 1, authenticatedAt: new Date() });
        }
        if (name === 'cancel') run = () => recovery.cancelAttempt(authority, f.attempt);
        if (name === 'revoke') run = () => recovery.revokeSession(authority, f.session);
        calls.push(run);
        const holder = await pool.connect();
        let pending;
        try {
          await holder.query('BEGIN');
          await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
          pending = run().then(value => ({ value }), error => ({ error }));
          let waiter;
          const deadline = Date.now() + 4000;
          while (Date.now() < deadline) {
            waiter = (await pool.query(`SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock'
              AND $1::integer=ANY(pg_blocking_pids(pid)) AND query LIKE '%AuthAdmissionControl%'`, [holder.processID])).rows[0];
            if (waiter) break;
            await delay(20);
          }
          assert.ok(waiter, 'Expected real service to wait on control: ' + name);
          await blocked({ processID: waiter.pid }, holder);
          await holder.query('COMMIT');
          assert.equal((await pending).error, undefined);
        } finally {
          await holder.query('ROLLBACK'); holder.release();
          if (pending) await pending;
        }
      }
      await pool.query(`UPDATE "AuthAdmissionControl" SET enabled=false WHERE id='admission'`);
      const before = (await pool.query(`SELECT (SELECT count(*) FROM "AuthSession") AS sessions,
        (SELECT count(*) FROM "AuthLoginAttempt" WHERE state='CANCELLED') AS cancelled,
        (SELECT count(*) FROM "AuthSession" WHERE "revokedAt" IS NOT NULL) AS revoked`)).rows[0];
      for (const run of calls) await assert.rejects(run,
        error => error.getStatus() === 503 && error.getResponse().code === 'AUTH_UNAVAILABLE');
      assert.deepEqual((await pool.query(`SELECT (SELECT count(*) FROM "AuthSession") AS sessions,
        (SELECT count(*) FROM "AuthLoginAttempt" WHERE state='CANCELLED') AS cancelled,
        (SELECT count(*) FROM "AuthSession" WHERE "revokedAt" IS NOT NULL) AS revoked`)).rows[0], before);
      await pool.query(`UPDATE "AuthAdmissionControl" SET enabled=true WHERE id='admission'`);
    });
    await check('existing session, recovery and Operations HTTP PostgreSQL regressions', async () => {
      for (const script of ['check-marketplace-session.cjs', 'check-auth-session-recovery.cjs', 'check-operations-session-http.cjs']) {
        stage = 'regression ' + script;
        await command(process.execPath, ['scripts/' + script], { env });
      }
    });
    await check('actual account-wide Marketplace session revocation, scope and rollback', async () => {
      const { MarketplaceSessionRevocationService, MarketplaceSessionRevocationAuthority } =
        require('../dist/sessions/marketplace-session-revocation.service.js');
      const { MarketplaceSessionStateService } = require('../dist/sessions/marketplace-session-state.service.js');
      const f = await transaction(c => fixture(c, { withoutFamily: true }));
      const other = await transaction(c => fixture(c, { withoutFamily: true }));
      const extra = randomUUID();
      await pool.query(`INSERT INTO "AuthSession" (id,"accountId",audience,"authenticatedAt","expiresAt")
        VALUES ($1,$2,'MARKETPLACE',now()-interval '2 days',now()-interval '1 day')`, [extra, f.account]);
      const proof = Symbol('synthetic admitted logout permission');
      const binding = { accountId: f.account, sessionId: f.session };
      const authority = {
        async resolve(value) { assert.equal(value, proof); return binding; },
        async requireCurrentPermission(value, tx) { assert.deepEqual(value, binding); assert.ok(tx.$queryRaw); },
      };
      const service = new MarketplaceSessionRevocationService(database, authority);
      await assert.rejects(() => new MarketplaceSessionRevocationService(database, new MarketplaceSessionRevocationAuthority()).revoke(proof),
        error => error.getResponse().code === 'AUTH_UNAVAILABLE');
      const rollbackDb = { client: { $transaction: run => database.client.$transaction(async tx => {
        await run(tx); throw new Error('synthetic precommit failure');
      }) } };
      await assert.rejects(() => new MarketplaceSessionRevocationService(rollbackDb, authority).revoke(proof),
        error => error.getResponse().code === 'AUTH_UNAVAILABLE');
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM "AuthSession" WHERE "accountId"=$1 AND "revokedAt" IS NOT NULL', [f.account])).rows[0].n, 0);
      assert.equal((await pool.query('SELECT "marketplaceAuthGeneration" FROM "Account" WHERE id=$1', [f.account])).rows[0].marketplaceAuthGeneration, 1);
      // Deterministically exercise a clock fraction that PostgreSQL rounds UP
      // when persisted at millisecond precision, while JS Date truncates it.
      // Replace the trusted clock expression in this fixture only, preserving
      // any precision cast in the service SQL. Other queries use the real clock.
      const fixedClock = new Date().toISOString().replace(/\.\d{3}Z$/, '.123789Z');
      const precisionDb = { client: { $transaction: run => database.client.$transaction(tx => run(new Proxy(tx, {
        get(target, name) {
          if (name !== '$queryRaw') return Reflect.get(target, name);
          return (strings, ...values) => {
            if (!strings.join('').includes('WITH stamp AS MATERIALIZED')) return target.$queryRaw(strings, ...values);
            const replaced = strings.map(text => text.replace('clock_timestamp()', `'${fixedClock}'::timestamptz`));
            replaced.raw = [...replaced];
            return target.$queryRaw(replaced, ...values);
          };
        },
      }))) } };
      const result = await new MarketplaceSessionRevocationService(precisionDb, authority).revoke(proof);
      assert.equal(result.revokedSessions, 2);
      assert.ok(result.revokedAt instanceof Date);
      const timestamps = (await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE "accountId"=$1', [f.account])).rows;
      assert.ok(timestamps.every(row => row.revokedAt.getTime() === result.revokedAt.getTime()));
      assert.equal(result.revokedAt.toISOString(), fixedClock.replace('.123789Z', '.124Z'));
      assert.equal((await pool.query('SELECT "marketplaceAuthGeneration", "credentialVersion" FROM "Account" WHERE id=$1', [f.account])).rows[0].marketplaceAuthGeneration, 2);
      assert.equal((await pool.query('SELECT "credentialVersion" FROM "Account" WHERE id=$1', [f.account])).rows[0].credentialVersion, 1);
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1', [other.session])).rows[0].revokedAt, null);
      const now = Math.floor(Date.now() / 1000);
      await assert.rejects(() => new MarketplaceSessionStateService(database).checkVerifiedClaims({
        sub: f.account, sid: f.session, aud: 'marketplace', iat: now, exp: now+60,
        auth_time: Math.floor(f.created.getTime()/1000),
      }), error => error.getResponse().code === 'SESSION_INVALID');
      await assert.rejects(() => service.revoke(proof), error => error.getResponse().code === 'SESSION_INVALID');
    });
    await check('current revocation authority rechecked after an observed control wait', async () => {
      const { MarketplaceSessionRevocationService } = require('../dist/sessions/marketplace-session-revocation.service.js');
      const { ForbiddenException } = require('@nestjs/common');
      const f = await transaction(c => fixture(c, { withoutFamily: true }));
      let allowed = true;
      const service = new MarketplaceSessionRevocationService(database, {
        async resolve() { return { accountId: f.account, sessionId: f.session }; },
        async requireCurrentPermission() { if (!allowed) throw new ForbiddenException(); },
      });
      const a = await pool.connect(); let pending;
      try {
        await a.query('BEGIN');
        await a.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
        pending = service.revoke(Symbol('fixture')).then(value => ({ value }), error => ({ error }));
        let waiter;
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          waiter = (await pool.query(`SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock'
            AND $1::integer=ANY(pg_blocking_pids(pid)) AND query LIKE '%AuthAdmissionControl%'`, [a.processID])).rows[0];
          if (waiter) break; await delay(20);
        }
        assert.ok(waiter); await blocked({ processID: waiter.pid }, a);
        allowed = false; await a.query('COMMIT');
        assert.equal((await pending).error.getStatus(), 403);
        assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1', [f.session])).rows[0].revokedAt, null);
      } finally { await a.query('ROLLBACK'); a.release(); if (pending) await pending; }
    });
    await check('session creation and actual bulk revocation serialize in both orders', async () => {
      const { MarketplaceSessionService } = require('../dist/sessions/marketplace-session.service.js');
      const { MarketplaceSessionRevocationService } = require('../dist/sessions/marketplace-session-revocation.service.js');
      for (const writerFirst of [true, false]) {
        const f = await transaction(c => fixture(c, { withoutFamily: true }));
        const authority = { async resolve() { return { accountId: f.account, sessionId: f.session }; },
          async requireCurrentPermission() {} };
        let release, ready;
        const gate = new Promise(resolve => { release = resolve; });
        const entered = new Promise(resolve => { ready = resolve; });
        const held = { client: { $transaction: run => database.client.$transaction(async tx => {
          const pid = (await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;
          const value = await run(tx); ready(pid); await gate; return value;
        }, { timeout: 15000 }) } };
        const create = db => new MarketplaceSessionService(db).createForAccount(f.account, new Date(), 1, 1);
        const revoke = db => new MarketplaceSessionRevocationService(db, authority).revoke(Symbol('fixture'));
        const first = (writerFirst ? create(held) : revoke(held)).then(value => ({ value }), error => { ready(null); return { error }; });
        const pid = await entered;
        assert.ok(pid);
        const second = (writerFirst ? revoke(database) : create(database)).then(value => ({ value }), error => ({ error }));
        try {
          let waiter;
          const deadline = Date.now()+4000;
          while (Date.now()<deadline) {
            waiter = (await pool.query(`SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock'
              AND $1::integer=ANY(pg_blocking_pids(pid))`, [pid])).rows[0];
            if (waiter) break; await delay(20);
          }
          assert.ok(waiter); await blocked({processID:waiter.pid}, {processID:pid});
        } finally { release(); }
        const [one,two] = await Promise.all([first,second]);
        assert.equal(one.error,undefined);
        if (writerFirst) {
          assert.equal(two.error,undefined);
          assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1', [one.value.sessionId])).rows[0].revokedAt);
        } else {
          assert.equal(two.error?.getResponse().code, 'INVALID_CREDENTIALS');
          // Synthetic fixture representing fresh validation after the fence.
          const generation = (await pool.query('SELECT "marketplaceAuthGeneration" FROM "Account" WHERE id=$1', [f.account])).rows[0].marketplaceAuthGeneration;
          const fresh = await new MarketplaceSessionService(database).createForAccount(f.account,new Date(),1,generation);
          assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1', [fresh.sessionId])).rows[0].revokedAt,null);
        }
      }
    });
    await check('real password verification paused across revocation fences all three issuance paths', async () => {
      const argon = require('argon2');
      const { CredentialsService } = require('../dist/credentials/credentials.service.js');
      const { MarketplaceSessionService } = require('../dist/sessions/marketplace-session.service.js');
      const { AttemptSessionService } = require('../dist/sessions/attempt-session.service.js');
      const { AuthAdmissionSessionService } = require('../dist/sessions/auth-admission-session.service.js');
      const { AuthAdmissionNamespaceService } = require('../dist/sessions/auth-admission-namespace.service.js');
      const { AuthAdmissionReservationService } = require('../dist/sessions/auth-admission-reservation.service.js');
      const { AuthAdmissionConsumptionService } = require('../dist/sessions/auth-admission-consumption.service.js');
      const { AuthAdmissionVerificationService } = require('../dist/sessions/auth-admission-verification.service.js');
      const { MarketplaceSessionRevocationService } = require('../dist/sessions/marketplace-session-revocation.service.js');
      const f = await transaction(c => fixture(c, { withoutFamily:true }));
      const password = 'synthetic-test-password-not-a-live-credential';
      const hash = await argon.hash(password,{type:argon.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
      await pool.query('UPDATE "Account" SET "passwordHash"=$2 WHERE id=$1',[f.account,hash]);
      const validator = new CredentialsService(database); await validator.onModuleInit();
      const scope = {callerIssuer:caller+':fence:'+randomUUID(),audience:'MARKETPLACE',contextBinding:f.context};
      const current = await new AuthAdmissionNamespaceService(database).current();
      const request = {...scope,namespaceId:current.namespaceId,attemptComponent:randomUUID()};
      const reservation = await new AuthAdmissionReservationService(database).reserve(request);
      const admitted = await new AuthAdmissionConsumptionService(database).consume({...request,authorization:reservation.authorization});
      assert.equal(admitted.status,'ADMITTED');
      const admission = {...request,attemptId:admitted.attemptId,verificationClaim:admitted.verificationClaim};
      await new AuthAdmissionVerificationService(database).start(admission);
      const attempt = randomUUID();
      await pool.query(`INSERT INTO "AuthLoginAttempt" (id,"callerIssuer",audience,"contextBinding","issuanceExpiresAt","recoveryExpiresAt")
        VALUES ($1,$2,'MARKETPLACE',$3,now()+interval '5 minutes',now()+interval '24 hours')`,[attempt,scope.callerIssuer,f.context]);
      const originalVerify=argon.verify;
      let release,started;
      const gate=new Promise(resolve=>{release=resolve;});
      const entered=new Promise(resolve=>{started=resolve;});
      let pending;
      try {
        argon.verify=async(...args)=>{started();await gate;return originalVerify(...args);};
        pending=validator.validate({email:f.account+'@example.test',password}).then(value=>({value}),error=>({error}));
        await entered;
        await new MarketplaceSessionRevocationService(database,{
          async resolve(){return {accountId:f.account,sessionId:f.session};},async requireCurrentPermission(){},
        }).revoke(Symbol('fixture authority'));
        release();
        const result=await pending; assert.equal(result.error,undefined);
        const stale=result.value; assert.equal(stale.marketplaceAuthGeneration,1);
        const attempts=[
          ()=>new MarketplaceSessionService(database).createForAccount(stale.accountId,stale.authenticatedAt,stale.credentialVersion,stale.marketplaceAuthGeneration),
          ()=>new AttemptSessionService(database).createForAttempt(scope,attempt,stale),
          ()=>new AuthAdmissionSessionService(database).create(admission,stale),
        ];
        for(const create of attempts)await assert.rejects(create,error=>error.getResponse().code==='INVALID_CREDENTIALS');
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM "AuthSession" WHERE "accountId"=$1',[f.account])).rows[0].n,1);
        assert.equal((await pool.query('SELECT state FROM "AuthLoginAttempt" WHERE id=$1',[admitted.attemptId])).rows[0].state,'ADMITTED');
      }finally{release();argon.verify=originalVerify;if(pending)await pending;}
      const fresh=await validator.validate({email:f.account+'@example.test',password});
      assert.equal(fresh.marketplaceAuthGeneration,2); assert.equal(fresh.credentialVersion,1);
      const created=await new MarketplaceSessionService(database).createForAccount(fresh.accountId,fresh.authenticatedAt,
        fresh.credentialVersion,fresh.marketplaceAuthGeneration);
      assert.ok(created.sessionId);
    });
    await check('generation maximum fails closed without revocation or password-version changes', async () => {
      const { MarketplaceSessionRevocationService }=require('../dist/sessions/marketplace-session-revocation.service.js');
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      await pool.query('UPDATE "Account" SET "marketplaceAuthGeneration"=2147483647 WHERE id=$1',[f.account]);
      const service=new MarketplaceSessionRevocationService(database,{async resolve(){return {accountId:f.account,sessionId:f.session};},
        async requireCurrentPermission(){assert.fail('Must deny before invoking permission port');}});
      await assert.rejects(()=>service.revoke(Symbol('fixture')),error=>error.getResponse().code==='AUTH_UNAVAILABLE');
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt,null);
      assert.equal((await pool.query('SELECT "marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[f.account])).rows[0].marketplaceAuthGeneration,2147483647);
    });
    await check('generation migration initializes populated accounts without changing password versions', async () => {
      const upgradeName='gigzlk_auth_generation_upgrade';
      await pool.query('CREATE DATABASE '+upgradeName);
      const upgradeUrl=new URL(url);upgradeUrl.pathname='/'+upgradeName;
      const upgrade=new Pool({connectionString:upgradeUrl.toString()});
      try{
        const names=readdirSync(resolve(root,'prisma/migrations')).filter(x=>/^\d/.test(x)).sort();
        const latest='20261206_marketplace_auth_generation', index=names.indexOf(latest);assert.ok(index>=0);
        for(const name of names.slice(0,index))await upgrade.query(readFileSync(resolve(root,'prisma/migrations',name,'migration.sql'),'utf8'));
        const id=randomUUID();await upgrade.query(`INSERT INTO "Account"(id,email,"emailNormalized","passwordHash","credentialVersion","updatedAt")
          VALUES ($1,'upgrade@example.test','upgrade@example.test','fixture-only',7,now())`,[id]);
        await upgrade.query(readFileSync(resolve(root,'prisma/migrations',latest,'migration.sql'),'utf8'));
        assert.deepEqual((await upgrade.query('SELECT "credentialVersion","marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[id])).rows[0],
          {credentialVersion:7,marketplaceAuthGeneration:1});
        await assert.rejects(()=>upgrade.query('UPDATE "Account" SET "marketplaceAuthGeneration"=0 WHERE id=$1',[id]),error=>error.code==='23514');
      }finally{await upgrade.end();}
    });
    await check('actual password change atomically replaces hash, fences and revokes sessions', async () => {
      const argon=require('argon2');
      const { CredentialsService }=require('../dist/credentials/credentials.service.js');
      const { MarketplacePasswordChangeService,MarketplacePasswordChangeAuthority }=require('../dist/credentials/marketplace-password-change.service.js');
      const { MarketplaceSessionService }=require('../dist/sessions/marketplace-session.service.js');
      const f=await transaction(c=>fixture(c,{withoutFamily:true})),other=await transaction(c=>fixture(c,{withoutFamily:true}));
      const previousPassword='previous synthetic password',nextPassword='next synthetic password';
      const previousHash=await argon.hash(previousPassword,{type:argon.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
      await pool.query('UPDATE "Account" SET "passwordHash"=$2 WHERE id=$1',[f.account,previousHash]);
      const validator=new CredentialsService(database);await validator.onModuleInit();
      const credentials=await validator.validate({email:f.account+'@example.test',password:previousPassword});
      const extra=await new MarketplaceSessionService(database).createForAccount(f.account,new Date(),1,1);
      const proof=Symbol('synthetic current-password/session proof');
      const binding={accountId:f.account,sessionId:f.session,credentialVersion:credentials.credentialVersion,
        marketplaceAuthGeneration:credentials.marketplaceAuthGeneration};
      const authority={async resolve(value){assert.equal(value,proof);return binding;},
        async requireCurrentPermission(value,tx){assert.deepEqual(value,binding);assert.ok(tx.$queryRaw);}};
      await assert.rejects(()=>new MarketplacePasswordChangeService(database,new MarketplacePasswordChangeAuthority()).change(proof,nextPassword),
        error=>error.getResponse().code==='AUTH_UNAVAILABLE');
      const rollbackDb={client:{$transaction:run=>database.client.$transaction(async tx=>{await run(tx);throw new Error('precommit fixture failure');})}};
      await assert.rejects(()=>new MarketplacePasswordChangeService(rollbackDb,authority).change(proof,nextPassword),
        error=>error.getResponse().code==='AUTH_UNAVAILABLE');
      const read=()=>pool.query('SELECT "passwordHash","credentialVersion","marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[f.account]);
      assert.deepEqual((await read()).rows[0],{passwordHash:previousHash,credentialVersion:1,marketplaceAuthGeneration:1});
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM "AuthSession" WHERE "accountId"=$1 AND "revokedAt" IS NOT NULL',[f.account])).rows[0].n,0);
      const service=new MarketplacePasswordChangeService(database,authority);
      const result=await service.change(proof,nextPassword);assert.equal(result.revokedSessions,2);
      assert.deepEqual(Object.keys(result).sort(),['changedAt','revokedSessions','status']);
      const stored=(await read()).rows[0];assert.equal(stored.credentialVersion,2);assert.equal(stored.marketplaceAuthGeneration,2);
      assert.notEqual(stored.passwordHash,nextPassword);assert.ok(await argon.verify(stored.passwordHash,nextPassword));
      assert.equal(await argon.verify(stored.passwordHash,previousPassword),false);
      for(const id of [f.session,extra.sessionId])assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[id])).rows[0].revokedAt.getTime(),result.changedAt.getTime());
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[other.session])).rows[0].revokedAt,null);
      await assert.rejects(()=>validator.validate({email:f.account+'@example.test',password:previousPassword}),error=>error.getResponse().code==='INVALID_CREDENTIALS');
      const fresh=await validator.validate({email:f.account+'@example.test',password:nextPassword});assert.equal(fresh.credentialVersion,2);
      await assert.rejects(()=>new MarketplaceSessionService(database).createForAccount(f.account,credentials.authenticatedAt,
        credentials.credentialVersion,credentials.marketplaceAuthGeneration),error=>error.getResponse().code==='INVALID_CREDENTIALS');
      await assert.rejects(()=>service.change(proof,'another synthetic password'),error=>error.getResponse().code==='PASSWORD_CHANGE_PROOF_INVALID');
      assert.deepEqual((await read()).rows[0],stored);
    });
    await check('password change rechecks grant and initiating-session eligibility after locks', async () => {
      const { MarketplacePasswordChangeService }=require('../dist/credentials/marketplace-password-change.service.js');
      const { ForbiddenException }=require('@nestjs/common');
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));let allowed=true;
      const service=new MarketplacePasswordChangeService(database,{async resolve(){return {accountId:f.account,sessionId:f.session,credentialVersion:1,marketplaceAuthGeneration:1};},
        async requireCurrentPermission(){if(!allowed)throw new ForbiddenException();}});
      const holder=await pool.connect();let pending;
      try{
        await holder.query('BEGIN');await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
        pending=service.change(Symbol('fixture'),'a permitted synthetic password').then(value=>({value}),error=>({error}));
        let waiter;const deadline=Date.now()+4000;
        while(Date.now()<deadline){waiter=(await pool.query(`SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock'
          AND $1::integer=ANY(pg_blocking_pids(pid)) AND query LIKE '%AuthAdmissionControl%'`,[holder.processID])).rows[0];if(waiter)break;await delay(20);}
        assert.ok(waiter);await blocked({processID:waiter.pid},holder);allowed=false;await holder.query('COMMIT');
        assert.equal((await pending).error.getStatus(),403);
        assert.equal((await pool.query('SELECT "credentialVersion" FROM "Account" WHERE id=$1',[f.account])).rows[0].credentialVersion,1);
      }finally{await holder.query('ROLLBACK');holder.release();if(pending)await pending;}
      const expired=await transaction(c=>fixture(c,{withoutFamily:true,expired:true}));
      const expiredService=new MarketplacePasswordChangeService(database,{async resolve(){return {accountId:expired.account,sessionId:expired.session,credentialVersion:1,marketplaceAuthGeneration:1};},
        async requireCurrentPermission(){}});
      await assert.rejects(()=>expiredService.change(Symbol('fixture'),'a permitted synthetic password'),error=>error.getResponse().code==='PASSWORD_CHANGE_PROOF_INVALID');
      assert.equal((await pool.query('SELECT "credentialVersion" FROM "Account" WHERE id=$1',[expired.account])).rows[0].credentialVersion,1);
    });
    await check('password changes and concurrent issuance serialize with stale-proof rejection', async () => {
      const { MarketplacePasswordChangeService }=require('../dist/credentials/marketplace-password-change.service.js');
      const { MarketplaceSessionService }=require('../dist/sessions/marketplace-session.service.js');
      for(const mode of ['creation-first','password-first','two-password-changes']){
        const f=await transaction(c=>fixture(c,{withoutFamily:true}));
        const authority={async resolve(){return {accountId:f.account,sessionId:f.session,credentialVersion:1,marketplaceAuthGeneration:1};},async requireCurrentPermission(){}};
        let ready,release;const entered=new Promise(resolve=>{ready=resolve;});const gate=new Promise(resolve=>{release=resolve;});
        const held={client:{$transaction:run=>database.client.$transaction(async tx=>{
          const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;
          const value=await run(tx);ready(pid);await gate;return value;
        },{timeout:15000})}};
        const change=(db,password)=>new MarketplacePasswordChangeService(db,authority).change(Symbol('fixture'),password);
        const create=db=>new MarketplaceSessionService(db).createForAccount(f.account,new Date(),1,1);
        const first=(mode==='creation-first'?create(held):change(held,'first synthetic password')).then(value=>({value}),error=>{ready(null);return {error};});
        const pid=await entered;assert.ok(pid);
        const second=(mode==='two-password-changes'?change(database,'second synthetic password'):
          mode==='creation-first'?change(database,'first synthetic password'):create(database)).then(value=>({value}),error=>({error}));
        try{
          let waiter;const deadline=Date.now()+4000;
          while(Date.now()<deadline){waiter=(await pool.query(`SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock'
            AND $1::integer=ANY(pg_blocking_pids(pid))`,[pid])).rows[0];if(waiter)break;await delay(20);}
          assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});
        }finally{release();}
        const [one,two]=await Promise.all([first,second]);assert.equal(one.error,undefined);
        if(mode==='creation-first'){
          assert.equal(two.error,undefined);assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[one.value.sessionId])).rows[0].revokedAt);
        }else assert.equal(two.error?.getResponse().code,mode==='password-first'?'INVALID_CREDENTIALS':'PASSWORD_CHANGE_PROOF_INVALID');
        assert.deepEqual((await pool.query('SELECT "credentialVersion","marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[f.account])).rows[0],
          {credentialVersion:2,marketplaceAuthGeneration:2});
      }
    });
    await check('password change loses safely to revocation during outside-lock hashing', async () => {
      const argon=require('argon2');
      const { MarketplacePasswordChangeService }=require('../dist/credentials/marketplace-password-change.service.js');
      const { MarketplaceSessionRevocationService }=require('../dist/sessions/marketplace-session-revocation.service.js');
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));let started,release;
      const entered=new Promise(resolve=>{started=resolve;});const gate=new Promise(resolve=>{release=resolve;});const original=argon.hash;let pending;
      try{
        argon.hash=async(...args)=>{started();await gate;return original(...args);};
        pending=new MarketplacePasswordChangeService(database,{async resolve(){return {accountId:f.account,sessionId:f.session,credentialVersion:1,marketplaceAuthGeneration:1};},
          async requireCurrentPermission(){}}).change(Symbol('fixture'),'a new synthetic password').then(value=>({value}),error=>({error}));
        await entered;
        await new MarketplaceSessionRevocationService(database,{async resolve(){return {accountId:f.account,sessionId:f.session};},async requireCurrentPermission(){}}).revoke(Symbol('fixture'));
        release();assert.equal((await pending).error.getResponse().code,'PASSWORD_CHANGE_PROOF_INVALID');
        const stored=(await pool.query('SELECT "passwordHash","credentialVersion","marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[f.account])).rows[0];
        assert.equal(stored.passwordHash,'synthetic-not-a-password');assert.equal(stored.credentialVersion,1);assert.equal(stored.marketplaceAuthGeneration,2);
      }finally{release();argon.hash=original;if(pending)await pending;}
    });
    const { MarketplacePasswordResetService }=require('../dist/credentials/marketplace-password-reset.service.js');
    const resetIssuer='urn:test:isolated-reset';
    const resetAuthority=accountId=>({
      async resolveIssue(){return {accountId,callerIssuer:resetIssuer,expiresAt:new Date(Date.now()+60000)};},
      async requireIssuePermission(){},async resolveConsumption(){return {callerIssuer:resetIssuer};},
      async requireConsumptionPermission(){},
    });
    await check('reset migration stores digest-only bindings and enforces uniqueness and deletion restriction',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      const service=new MarketplacePasswordResetService(database,resetAuthority(f.account));
      const issued=await service.issue(Symbol('isolated issue'));
      const row=(await pool.query('SELECT * FROM "PasswordResetProof" WHERE id=$1',[issued.proofId])).rows[0];
      assert.equal(row.callerIssuer,resetIssuer);assert.equal(row.issuedCredentialVersion,1);assert.equal(row.issuedMarketplaceGeneration,1);
      assert.equal(row.emailNormalized,f.account+'@example.test');assert.equal(row.consumedAt,null);
      assert.match(row.digest,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(row).includes(issued.token),false);
      await transaction(async c=>{
        await rejected(c,'23505',()=>c.query(`INSERT INTO "PasswordResetProof" SELECT $1::uuid,"accountId","callerIssuer","emailNormalized",
          "digestVersion","digest","issuedCredentialVersion","issuedMarketplaceGeneration","createdAt","expiresAt","consumedAt","supersededAt"
          FROM "PasswordResetProof" WHERE id=$2`,[randomUUID(),issued.proofId]));
        await rejected(c,'23514',()=>c.query('UPDATE "PasswordResetProof" SET "expiresAt"="createdAt" WHERE id=$1',[issued.proofId]));
        await rejected(c,'23503',()=>c.query('DELETE FROM "Account" WHERE id=$1',[f.account]));
      });
    });
    await check('reset consumption changes password, consumes proof and revokes sessions atomically; stale and replay proofs fail',async()=>{
      const argon=require('argon2');const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      const service=new MarketplacePasswordResetService(database,resetAuthority(f.account));
      const first=await service.issue(Symbol('isolated')),second=await service.issue(Symbol('isolated'));
      const result=await service.consume(Symbol('isolated'),first.token,'a reset synthetic password');
      assert.equal(result.status,'PASSWORD_RESET');assert.equal(result.revokedSessions,1);
      const account=(await pool.query('SELECT "passwordHash","credentialVersion","marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[f.account])).rows[0];
      assert.equal(account.credentialVersion,2);assert.equal(account.marketplaceAuthGeneration,2);
      assert.ok(await argon.verify(account.passwordHash,'a reset synthetic password'));
      assert.equal((await pool.query('SELECT "consumedAt" FROM "PasswordResetProof" WHERE id=$1',[first.proofId])).rows[0].consumedAt.getTime(),result.resetAt.getTime());
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt.getTime(),result.resetAt.getTime());
      for(const token of [first.token,second.token])await assert.rejects(()=>service.consume(Symbol('isolated'),token,'another synthetic password'),e=>e.getResponse().code==='PASSWORD_RESET_PROOF_INVALID');
      assert.equal((await pool.query('SELECT "credentialVersion" FROM "Account" WHERE id=$1',[f.account])).rows[0].credentialVersion,2);
    });
    await check('reset permission loss and rollback preserve password, proof and sessions',async()=>{
      const { ForbiddenException }=require('@nestjs/common');const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      const authority=resetAuthority(f.account),service=new MarketplacePasswordResetService(database,authority);
      const issued=await service.issue(Symbol('isolated'));
      const rolledBack={client:{passwordResetProof:database.client.passwordResetProof,$transaction:run=>database.client.$transaction(async tx=>{await run(tx);throw new Error('synthetic rollback');})}};
      await assert.rejects(()=>new MarketplacePasswordResetService(rolledBack,authority).consume(Symbol('isolated'),issued.token,'a reset synthetic password'),e=>e.getResponse().code==='AUTH_UNAVAILABLE');
      authority.requireConsumptionPermission=async()=>{throw new ForbiddenException();};
      await assert.rejects(()=>service.consume(Symbol('isolated'),issued.token,'a reset synthetic password'),e=>e.getStatus()===403);
      assert.equal((await pool.query('SELECT "consumedAt" FROM "PasswordResetProof" WHERE id=$1',[issued.proofId])).rows[0].consumedAt,null);
      assert.equal((await pool.query('SELECT "passwordHash","credentialVersion" FROM "Account" WHERE id=$1',[f.account])).rows[0].passwordHash,'synthetic-not-a-password');
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt,null);
    });
    await check('competing reset consumers serialize at C and only one changes the account',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true})),authority=resetAuthority(f.account);
      const issued=await new MarketplacePasswordResetService(database,authority).issue(Symbol('isolated'));
      let ready,release;const entered=new Promise(r=>{ready=r;}),gate=new Promise(r=>{release=r;});
      const held={client:{passwordResetProof:database.client.passwordResetProof,$transaction:run=>database.client.$transaction(async tx=>{
        const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;const result=await run(tx);ready(pid);await gate;return result;
      },{timeout:15000})}};
      const first=new MarketplacePasswordResetService(held,authority).consume(Symbol('isolated'),issued.token,'first synthetic reset password').then(value=>({value}),error=>{ready(null);return {error};});
      const pid=await entered;assert.ok(pid);
      const second=new MarketplacePasswordResetService(database,authority).consume(Symbol('isolated'),issued.token,'second synthetic reset password').then(value=>({value}),error=>({error}));
      try{let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[pid])).rows[0];if(waiter)break;await delay(20);}
        assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});
      }finally{release();}
      const [one,two]=await Promise.all([first,second]);assert.equal(one.error,undefined);assert.equal(two.error.getResponse().code,'PASSWORD_RESET_PROOF_INVALID');
      assert.equal((await pool.query('SELECT "credentialVersion" FROM "Account" WHERE id=$1',[f.account])).rows[0].credentialVersion,2);
    });
    await check('expired, changed-email, exhausted and invalidated reset proofs cannot change credentials',async()=>{
      for(const mode of ['expiry','email','maximum','revoked']){
        const f=await transaction(c=>fixture(c,{withoutFamily:true}));const service=new MarketplacePasswordResetService(database,resetAuthority(f.account));
        const issued=await service.issue(Symbol('isolated'));
        if(mode==='expiry')await pool.query('UPDATE "PasswordResetProof" SET "createdAt"=now()-interval \'2 hours\',"expiresAt"=now()-interval \'1 hour\' WHERE id=$1',[issued.proofId]);
        if(mode==='email')await pool.query('UPDATE "Account" SET "emailNormalized"=$2 WHERE id=$1',[f.account,'changed-'+f.account+'@example.test']);
        if(mode==='maximum')await pool.query('UPDATE "Account" SET "credentialVersion"=2147483647 WHERE id=$1',[f.account]);
        if(mode==='revoked'){
          const { MarketplaceSessionRevocationService }=require('../dist/sessions/marketplace-session-revocation.service.js');
          await new MarketplaceSessionRevocationService(database,{async resolve(){return {accountId:f.account,sessionId:f.session};},async requireCurrentPermission(){}}).revoke(Symbol('isolated'));
        }
        await assert.rejects(()=>service.consume(Symbol('isolated'),issued.token,'a reset synthetic password'),e=>e.getResponse().code==='PASSWORD_RESET_PROOF_INVALID');
        assert.equal((await pool.query('SELECT "consumedAt" FROM "PasswordResetProof" WHERE id=$1',[issued.proofId])).rows[0].consumedAt,null);
      }
    });
    const {PasswordResetV1Service}=require('../dist/credentials/password-reset-v1.service.js');
    const resetV1Authority=accountId=>({async resolve(){return {accountId,callerIssuer:resetIssuer};},async requireCurrent(binding){assert.ok(Object.isFrozen(binding));}});
    await check('v1 reset expiry is exactly 30 database minutes and supersession preserves digest-only evidence',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));const issuer=new PasswordResetV1Service(database,resetV1Authority(f.account));
      const first=await issuer.issue(Symbol('isolated')),second=await issuer.issue(Symbol('isolated'));
      const rows=(await pool.query('SELECT * FROM "PasswordResetProof" WHERE "accountId"=$1 ORDER BY "createdAt",id',[f.account])).rows;
      assert.equal(rows.length,2);assert.ok(rows.find(r=>r.id===first.proofId).supersededAt);
      for(const row of rows){assert.equal(row.expiresAt-row.createdAt,1800000);assert.ok(!JSON.stringify(row).includes(first.token)&&!JSON.stringify(row).includes(second.token));}
      const consumer=new MarketplacePasswordResetService(database,resetAuthority(f.account));
      await assert.rejects(()=>consumer.consume(Symbol('isolated'),first.token,'a reset synthetic password'),e=>e.getResponse().code==='PASSWORD_RESET_PROOF_INVALID');
      const winners=await Promise.allSettled([consumer.consume(Symbol('isolated'),second.token,'first v1 synthetic password'),consumer.consume(Symbol('isolated'),second.token,'second v1 synthetic password')]);
      assert.equal(winners.filter(r=>r.status==='fulfilled').length,1);
      const a=(await pool.query('SELECT "credentialVersion","marketplaceAuthGeneration" FROM "Account" WHERE id=$1',[f.account])).rows[0];assert.equal(a.credentialVersion,2);assert.equal(a.marketplaceAuthGeneration,2);
      assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt);
    });
    async function observeResetWait(pid,count=1){
      const deadline=Date.now()+4000;
      for(;;){const n=(await pool.query("SELECT count(*)::int n FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(pid))",[pid])).rows[0].n;
        if(n>=count)return;assert.ok(Date.now()<deadline,'must observe real reset writer wait');await new Promise(setImmediate);}
    }
    await check('v1 reset grant revoked during a real control wait denies before proof insertion',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));let allowed=true;const a=resetV1Authority(f.account);a.requireCurrent=async()=>{if(!allowed)throw Error('revoked');};
      const held=await pool.connect();let work;
      try{await held.query('BEGIN');await held.query('SELECT id FROM "AuthAdmissionControl" WHERE id=$1 FOR UPDATE',['admission']);
        work=new PasswordResetV1Service(database,a).issue(Symbol('isolated')).then(value=>({value}),error=>({error}));
        await observeResetWait(held.processID);allowed=false;await held.query('COMMIT');assert.ok((await work).error);
        assert.equal((await pool.query('SELECT count(*)::int n FROM "PasswordResetProof" WHERE "accountId"=$1',[f.account])).rows[0].n,0);
      }finally{await held.query('ROLLBACK').catch(()=>{});held.release();if(work)await work;}
    });
    await check('reset expiry during an observed control wait denies without credential changes',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));const issued=await new PasswordResetV1Service(database,resetV1Authority(f.account)).issue(Symbol('isolated'));
      const consumer=new MarketplacePasswordResetService(database,resetAuthority(f.account));const held=await pool.connect();let work;
      try{await held.query('BEGIN');await held.query('SELECT id FROM "AuthAdmissionControl" WHERE id=$1 FOR UPDATE',['admission']);
       work=consumer.consume(Symbol('isolated'),issued.token,'expiry synthetic reset password').then(value=>({value}),error=>({error}));await observeResetWait(held.processID);
       await held.query("UPDATE \"PasswordResetProof\" SET \"createdAt\"=clock_timestamp()-interval '2 hours',\"expiresAt\"=clock_timestamp()-interval '1 hour' WHERE id=$1",[issued.proofId]);await held.query('COMMIT');
       assert.equal((await work).error.getResponse().code,'PASSWORD_RESET_PROOF_INVALID');
       assert.equal((await pool.query('SELECT "credentialVersion" v FROM "Account" WHERE id=$1',[f.account])).rows[0].v,1);
       assert.equal((await pool.query('SELECT "consumedAt" FROM "PasswordResetProof" WHERE id=$1',[issued.proofId])).rows[0].consumedAt,null);
      }finally{await held.query('ROLLBACK').catch(()=>{});held.release();if(work)await work;}
    });
    for(const order of ['issue-first','consume-first'])await check('v1 request/consume serialize with '+order,async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      let ready,release;const acquired=new Promise(r=>{ready=r;}),resume=new Promise(r=>{release=r;});
      const issuingAuthority=resetV1Authority(f.account),consumingAuthority=resetAuthority(f.account);
      const issuer=new PasswordResetV1Service(database,issuingAuthority);
      const old=await issuer.issue(Symbol('isolated'));
      const pause=async(_binding,tx)=>{const row=await tx.$queryRawUnsafe('SELECT pg_backend_pid()::int AS pid');ready(row[0].pid);await resume;};
      if(order==='issue-first')issuingAuthority.requireCurrent=pause;else consumingAuthority.requireConsumptionPermission=async(_caller,_target,tx)=>pause(null,tx);
      const consumer=new MarketplacePasswordResetService(database,consumingAuthority);
      const issue=()=>issuer.issue(Symbol('isolated')).then(value=>({value}),error=>({error}));
      const consume=()=>consumer.consume(Symbol('isolated'),old.token,'concurrent reset synthetic password').then(value=>({value}),error=>({error}));
      let one,two;
      try{
       one=order==='issue-first'?issue():consume();const pid=await Promise.race([acquired,one.then(()=>{throw Error('first writer did not acquire locks');})]);
       two=order==='issue-first'?consume():issue();await observeResetWait(pid);release();
       const first=await one,second=await two;assert.ok(first.value,'first operation must commit');
       if(order==='issue-first')assert.equal(second.error.getResponse().code,'PASSWORD_RESET_PROOF_INVALID');
       else {assert.ok(second.value);const row=(await pool.query('SELECT "issuedCredentialVersion" v FROM "PasswordResetProof" WHERE id=$1',[second.value.proofId])).rows[0];assert.equal(row.v,2);}
      }finally{release();if(one)await one;if(two)await two;}
    });
    const {PasswordResetRateService}=require('../dist/credentials/password-reset-rate.service.js');
    const previousRateNodeEnv=process.env.NODE_ENV;process.env.NODE_ENV='test';
    const rateKey=randomBytes(32),rateKeyId='isolated-rate-v1';
    const rateAuthority={async resolve(proof){return Object.freeze({...proof});},async requireCurrent(){}};
    const rate=new PasswordResetRateService(database,rateAuthority,rateKeyId,rateKey);
    const rateBinding=ip=>({callerIssuer:'urn:test:reset-rate',operationId:randomUUID(),trustedClientIp:ip});
    await check('reset rates deny disabled control then retain keyed metadata only',async()=>{
      await assert.rejects(()=>rate.admit(rateBinding('192.0.2.1'),'synthetic@example.test'),e=>e.getResponse().code==='AUTH_UNAVAILABLE');
      await pool.query('UPDATE "PasswordResetRateControl" SET enabled=true,"keyId"=$1,"keyFingerprint"=$2,"retainedLimit"=10000 WHERE id=$3',[rateKeyId,createHash('sha256').update(rateKey).digest('hex'),'reset-v1']);
      const binding=rateBinding('192.0.2.1');const first=await rate.admit(binding,'Synthetic@Example.Test');
      assert.equal(first.decision,'ISSUE_ALLOWED');assert.deepEqual(await rate.admit({...binding,trustedClientIp:'::ffff:192.0.2.1'},'synthetic@example.test'),first);
      const row=(await pool.query('SELECT * FROM "PasswordResetRateAttempt" WHERE "operationId"=$1',[binding.operationId])).rows[0];
      assert.ok(!JSON.stringify(row).includes('example.test')&&!JSON.stringify(row).includes('192.0.2.1'));
      await assert.rejects(()=>rate.admit(binding,'different@example.test'),e=>e.getResponse().code==='RESET_OPERATION_CONFLICT');
      await assert.rejects(()=>new PasswordResetRateService(database,rateAuthority,rateKeyId,randomBytes(32)).admit(rateBinding('192.0.2.1'),'synthetic@example.test'));
    });
    await check('five-per-email limit serializes concurrent attempts including absent account addresses',async()=>{
      const email='never-an-account-'+randomUUID()+'@example.test';
      const results=await Promise.all(Array.from({length:9},()=>rate.admit(rateBinding('192.0.2.2'),email)));
      assert.equal(results.filter(r=>r.decision==='ISSUE_ALLOWED').length,5);assert.equal(results.filter(r=>r.decision==='EMAIL_SUPPRESSED').length,4);
    });
    await check('twenty-per-trusted-IP limit includes email suppression and never trusts a request header',async()=>{
      const results=[];for(let i=0;i<22;i++)results.push(await rate.admit(rateBinding('192.0.2.3'),(i<7?'same':'other'+i)+'@example.test'));
      assert.equal(results.filter(r=>r.decision==='IP_THROTTLED').length,2);assert.equal(results.filter(r=>r.decision==='EMAIL_SUPPRESSED').length,2);
      await assert.rejects(()=>new PasswordResetRateService(database,undefined,rateKeyId,rateKey).admit({headers:{'x-forwarded-for':'192.0.2.4'}},'a@example.test'));
    });
    await check('retained exact rate outcomes recover at capacity while new work denies',async()=>{
      const b=rateBinding('192.0.2.5'),saved=await rate.admit(b,'capacity@example.test');
      await pool.query('UPDATE "PasswordResetRateControl" SET "retainedLimit"=(SELECT count(*)::int FROM "PasswordResetRateAttempt") WHERE id=$1',['reset-v1']);
      assert.deepEqual(await rate.admit(b,'capacity@example.test'),saved);
      await assert.rejects(()=>rate.admit(rateBinding('192.0.2.5'),'new@example.test'));
      await pool.query('UPDATE "PasswordResetRateControl" SET "retainedLimit"=10000 WHERE id=$1',['reset-v1']);
    });
    await check('rate authority revoked during an observed C lock wait leaves no admission',async()=>{
      const blocker=await pool.connect();let work,allowed=true;const b=rateBinding('192.0.2.9');
      try{
        await blocker.query('BEGIN');await blocker.query('SELECT id FROM "AuthAdmissionControl" WHERE id=$1 FOR UPDATE',['admission']);
        const scoped=new PasswordResetRateService(database,{...rateAuthority,async requireCurrent(){assert.ok(allowed);}},rateKeyId,rateKey);
        work=scoped.admit(b,'lockwait@example.test').then(value=>({value}),error=>({error}));
        let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[blocker.processID])).rows[0];if(waiter)break;await delay(10);}
        assert.ok(waiter);allowed=false;await blocker.query('COMMIT');const result=await work;assert.equal(result.error.getResponse().code,'AUTH_UNAVAILABLE');
        assert.equal((await pool.query('SELECT count(*) FROM "PasswordResetRateAttempt" WHERE "operationId"=$1',[b.operationId])).rows[0].count,'0');
      }finally{await blocker.query('ROLLBACK');blocker.release();if(work)await work;}
    });
    const {PasswordResetRequestService}=require('../dist/credentials/password-reset-request.service.js');
    const requestKey=randomBytes(32),requestKeyId='isolated-reset-request-v1';
    let requestGrantCurrent=true;
    const requestAuthority={async resolve(proof,action,input){assert.equal(proof.operationId,input.operationId);return {callerIssuer:proof.callerIssuer,operationId:proof.operationId,grantId:'isolated-'+action,grantVersion:1};},async requireCurrent(){assert.ok(requestGrantCurrent);}};
    const queue=new PasswordResetRequestService(database,requestAuthority,requestKeyId,requestKey);
    const requestSignal=()=>new AbortController().signal;
    let retainedRequest;
    await check('durable reset admission is account-independent and encrypted before acknowledgement',async()=>{
      const known=await transaction(c=>fixture(c,{withoutFamily:true}));
      const knownEmail=(await pool.query('SELECT email FROM "Account" WHERE id=$1',[known.account])).rows[0].email;
      const first=rateBinding('192.0.2.20');await rate.admit(first,knownEmail);
      await assert.rejects(()=>queue.record(first,{operationId:first.operationId,email:knownEmail},requestSignal()));
      await pool.query('UPDATE "PasswordResetRequestControl" SET enabled=true,"keyId"=$1,"keyFingerprint"=$2,"retainedLimit"=10000 WHERE id=$3',[requestKeyId,createHash('sha256').update(requestKey).digest('hex'),'reset-requests-v1']);
      for(const email of [knownEmail,'absent-'+randomUUID()+'@example.test']){
        const b=email===knownEmail?first:rateBinding('192.0.2.21');if(b!==first)await rate.admit(b,email);
        assert.deepEqual(await queue.record(b,{operationId:b.operationId,email},requestSignal()),{operationId:b.operationId,status:'REQUEST_RECORDED'});
        const row=(await pool.query('SELECT * FROM "PasswordResetRequest" WHERE "operationId"=$1',[b.operationId])).rows[0];assert.equal(row.state,'PENDING');assert.ok(!JSON.stringify(row).includes(email));assert.ok(!JSON.stringify(row).includes('gpr1.'));
        retainedRequest={b,email};
      }
    });
    await check('durable reset requests have one claim and never automatically reissue uncertain work',async()=>{
      const {b,email}=retainedRequest;
      const claims=await Promise.all([queue.claim(b,b.operationId),queue.claim(b,b.operationId)]);assert.equal(claims.filter(Boolean).length,1);assert.deepEqual(claims.find(Boolean),{operationId:b.operationId,email});
      await queue.settle(b,b.operationId,'UNCERTAIN');await queue.settle(b,b.operationId,'UNCERTAIN');assert.equal(await queue.claim(b,b.operationId),null);
      await queue.record(b,{operationId:b.operationId,email},requestSignal());assert.equal((await pool.query('SELECT state FROM "PasswordResetRequest" WHERE "operationId"=$1',[b.operationId])).rows[0].state,'UNCERTAIN');
      await assert.rejects(()=>queue.record(b,{operationId:b.operationId,email:'changed@example.test'},requestSignal()),e=>e.getResponse().code==='RESET_OPERATION_CONFLICT');
      await assert.rejects(()=>pool.query('DELETE FROM "PasswordResetRequest" WHERE "operationId"=$1',[b.operationId]));
      await assert.rejects(()=>pool.query('UPDATE "PasswordResetRequest" SET "encryptedEmail"=$1 WHERE "operationId"=$2',['changed',b.operationId]));
    });
    await check('lost reset request COMMIT acknowledgement preserves one reconcilable original request',async()=>{
      const b=rateBinding('192.0.2.22'),email='lost-request-ack@example.test';await rate.admit(b,email);
      const uncertainDatabase={client:{$transaction:async run=>{await database.client.$transaction(run);throw Error('synthetic lost queue commit ACK');}}};
      const lost=new PasswordResetRequestService(uncertainDatabase,requestAuthority,requestKeyId,requestKey);
      await assert.rejects(()=>lost.record(b,{operationId:b.operationId,email},requestSignal()));
      assert.equal((await pool.query('SELECT count(*) FROM "PasswordResetRequest" WHERE "operationId"=$1',[b.operationId])).rows[0].count,'1');
      assert.deepEqual(await queue.record(b,{operationId:b.operationId,email},requestSignal()),{operationId:b.operationId,status:'REQUEST_RECORDED'});
      const lostClaim=new PasswordResetRequestService(uncertainDatabase,requestAuthority,requestKeyId,requestKey);await assert.rejects(()=>lostClaim.claim(b,b.operationId));assert.equal(await queue.claim(b,b.operationId),null);
    });
    await check('suppressed reset requests are durable and capacity denial preserves existing identities',async()=>{
      const email='request-suppression@example.test';let suppressed;
      for(let i=0;i<6;i++){const b=rateBinding('192.0.2.23');const admission=await rate.admit(b,email);if(admission.decision==='EMAIL_SUPPRESSED')suppressed=b;}
      assert.ok(suppressed);await queue.record(suppressed,{operationId:suppressed.operationId,email},requestSignal());assert.equal(await queue.claim(suppressed,suppressed.operationId),null);
      assert.equal((await pool.query('SELECT state FROM "PasswordResetRequest" WHERE "operationId"=$1',[suppressed.operationId])).rows[0].state,'SUPPRESSED');
      await pool.query('UPDATE "PasswordResetRequestControl" SET "retainedLimit"=(SELECT count(*)::int FROM "PasswordResetRequest")');
      await queue.record(suppressed,{operationId:suppressed.operationId,email},requestSignal());
      const b=rateBinding('192.0.2.24');await rate.admit(b,'capacity-request@example.test');await assert.rejects(()=>queue.record(b,{operationId:b.operationId,email:'capacity-request@example.test'},requestSignal()));
      await pool.query('UPDATE "PasswordResetRequestControl" SET "retainedLimit"=10000');
    });
    await check('reset queue rechecks grant revocation after a real control lock wait',async()=>{
      const b=rateBinding('192.0.2.25'),email='request-revocation@example.test';await rate.admit(b,email);
      const blocker=await pool.connect();let pending;
      try{
        await blocker.query('BEGIN');await blocker.query('SELECT id FROM "AuthAdmissionControl" WHERE id=$1 FOR UPDATE',['admission']);
        pending=queue.record(b,{operationId:b.operationId,email},requestSignal()).then(value=>({value}),error=>({error}));
        let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[blocker.processID])).rows[0];if(waiter)break;await delay(10);}
        assert.ok(waiter);requestGrantCurrent=false;await blocker.query('COMMIT');assert.equal((await pending).error.getResponse().code,'AUTH_UNAVAILABLE');
        assert.equal((await pool.query('SELECT count(*) FROM "PasswordResetRequest" WHERE "operationId"=$1',[b.operationId])).rows[0].count,'0');
      }finally{await blocker.query('ROLLBACK');blocker.release();if(pending)await pending;requestGrantCurrent=true;}
    });
    if(previousRateNodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previousRateNodeEnv;
    const {MarketplaceLoginReferenceService,MarketplaceLoginReferenceAuthority}=require('../dist/sessions/marketplace-login-reference.service.js');
    const {AuthSessionRecoveryService}=require('../dist/sessions/auth-session-recovery.service.js');
    const referenceAuthority=f=>({async resolve(){return {callerIssuer:caller,audience:'MARKETPLACE',contextBinding:f.context,attemptId:f.attempt};},async requireCurrentPermission(){}});
    const referenceService=(db,f,authority=referenceAuthority(f))=>new MarketplaceLoginReferenceService(db,authority,new AuthSessionRecoveryService(db));
    await check('login reference lookup separates historical outcome from current validity without replaying credentials',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));const service=referenceService(database,f);
      await assert.rejects(()=>referenceService(database,f,new MarketplaceLoginReferenceAuthority()).lookup(Symbol('fixture'),f.attempt),e=>e.getResponse().code==='AUTH_UNAVAILABLE');
      const outcome=await service.lookup(Symbol('fixture'),f.attempt);
      assert.deepEqual(Object.keys(outcome).sort(),['attemptId','attemptState','session']);
      assert.equal(outcome.attemptState,'COMMITTED');assert.equal(outcome.session.validity,'VALID');assert.equal(outcome.session.sessionId,f.session);
      await pool.query('UPDATE "AuthSession" SET "expiresAt"=now()-interval \'1 second\' WHERE id=$1',[f.session]);
      const expired=await service.lookup(Symbol('fixture'),f.attempt);assert.equal(expired.attemptState,'COMMITTED');assert.equal(expired.session.validity,'INVALID');
      const other=referenceAuthority({...f,context:randomUUID()});
      await assert.rejects(()=>referenceService(database,f,other).lookup(Symbol('fixture'),f.attempt),e=>e.getResponse().code==='LOGIN_REFERENCE_UNRESOLVED');
      await assert.rejects(()=>referenceService(database,f,other).logout(Symbol('fixture'),f.attempt),e=>e.getResponse().code==='LOGIN_REFERENCE_UNRESOLVED');
    });
    await check('reference logout atomically cancels original attempt and only its session; repeat confirms the same terminal state',async()=>{
      const {MarketplaceSessionService}=require('../dist/sessions/marketplace-session.service.js');
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));const service=referenceService(database,f);
      const other=await new MarketplaceSessionService(database).createForAccount(f.account,new Date(),1,1);
      const result=await service.logout(Symbol('fixture'),f.attempt);assert.deepEqual(result,{attemptId:f.attempt,status:'AUTH_ATTEMPT_CANCELLED'});
      const revoked=(await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt;assert.ok(revoked);
      await service.logout(Symbol('fixture'),f.attempt);
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt.getTime(),revoked.getTime());
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[other.sessionId])).rows[0].revokedAt,null);
      const outcome=await service.lookup(Symbol('fixture'),f.attempt);assert.equal(outcome.attemptState,'CANCELLED');assert.equal(outcome.session.validity,'INVALID');
    });
    await check('reference logout rollback and current grant denial preserve the original operation',async()=>{
      const {ForbiddenException}=require('@nestjs/common');const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      const rolledBack={client:{$transaction:run=>database.client.$transaction(async tx=>{await run(tx);throw new Error('synthetic rollback');})}};
      await assert.rejects(()=>referenceService(rolledBack,f).logout(Symbol('fixture'),f.attempt),e=>e.getResponse().code==='AUTH_UNAVAILABLE');
      const authority=referenceAuthority(f);authority.requireCurrentPermission=async()=>{throw new ForbiddenException();};
      await assert.rejects(()=>referenceService(database,f,authority).logout(Symbol('fixture'),f.attempt),e=>e.getStatus()===403);
      assert.equal((await pool.query('SELECT state FROM "AuthLoginAttempt" WHERE id=$1',[f.attempt])).rows[0].state,'COMMITTED');
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt,null);
    });
    await check('reference cancellation and real attempt issuance serialize in both commit orders',async()=>{
      const {AttemptSessionService}=require('../dist/sessions/attempt-session.service.js');
      for(const mode of ['issuance-first','logout-first']){
        const f=await transaction(c=>fixture(c,{withoutFamily:true}));
        await pool.query('DELETE FROM "AuthSession" WHERE id=$1',[f.session]);
        await pool.query('UPDATE "AuthLoginAttempt" SET state=\'ADMITTED\',"reservationId"=NULL,"issuanceExpiresAt"=now()+interval \'5 minutes\',"recoveryExpiresAt"=now()+interval \'24 hours\' WHERE id=$1',[f.attempt]);
        const binding={callerIssuer:caller,audience:'MARKETPLACE',contextBinding:f.context};
        const create=db=>new AttemptSessionService(db).createForAttempt(binding,f.attempt,{accountId:f.account,authenticatedAt:new Date(),credentialVersion:1,marketplaceAuthGeneration:1});
        let ready,release;const entered=new Promise(r=>{ready=r;}),gate=new Promise(r=>{release=r;});
        const held={client:{$transaction:run=>database.client.$transaction(async tx=>{
          const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;const result=await run(tx);ready(pid);await gate;return result;
        },{timeout:15000})}};
        const first=(mode==='issuance-first'?create(held):referenceService(held,f).logout(Symbol('fixture'),f.attempt)).then(value=>({value}),error=>{ready(null);return {error};});
        const pid=await entered;assert.ok(pid);
        const second=(mode==='issuance-first'?referenceService(database,f).logout(Symbol('fixture'),f.attempt):create(database)).then(value=>({value}),error=>({error}));
        try{let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[pid])).rows[0];if(waiter)break;await delay(20);}
          assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});
        }finally{release();}
        const [one,two]=await Promise.all([first,second]);assert.equal(one.error,undefined);
        if(mode==='issuance-first'){
          assert.equal(two.error,undefined);assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[one.value.sessionId])).rows[0].revokedAt);
        }else{assert.ok(two.error);assert.equal((await pool.query('SELECT count(*)::integer AS n FROM "AuthSession" WHERE "loginAttemptId"=$1',[f.attempt])).rows[0].n,0);}
        assert.equal((await pool.query('SELECT state FROM "AuthLoginAttempt" WHERE id=$1',[f.attempt])).rows[0].state,'CANCELLED');
      }
    });
    await check('reference lookup and logout recheck local permission after an observed control wait',async()=>{
      const {ForbiddenException}=require('@nestjs/common');
      for(const action of ['lookup','logout']){
        const f=await transaction(c=>fixture(c,{withoutFamily:true}));let allowed=true;
        const authority=referenceAuthority(f);authority.requireCurrentPermission=async()=>{if(!allowed)throw new ForbiddenException();};
        const holder=await pool.connect();let pending;
        try{
          await holder.query('BEGIN');await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
          pending=referenceService(database,f,authority)[action](Symbol('fixture'),f.attempt).then(value=>({value}),error=>({error}));
          let waiter;const deadline=Date.now()+4000;
          while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[holder.processID])).rows[0];if(waiter)break;await delay(20);}
          assert.ok(waiter);await blocked({processID:waiter.pid},holder);allowed=false;await holder.query('COMMIT');
          assert.equal((await pending).error.getStatus(),403);
          assert.equal((await pool.query('SELECT state FROM "AuthLoginAttempt" WHERE id=$1',[f.attempt])).rows[0].state,'COMMITTED');
          assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt,null);
        }finally{await holder.query('ROLLBACK');holder.release();if(pending)await pending;}
      }
    });
    const {AuthAdmissionSessionService}=require('../dist/sessions/auth-admission-session.service.js');
    const {MarketplaceLoginIssuanceService,MarketplaceLoginIssuanceAuthority}=require('../dist/sessions/marketplace-login-issuance.service.js');
    const {signMarketplaceAccessToken}=require('../dist/access-tokens/sign-marketplace-access-token.js');
    const {verifyMarketplaceAccessToken}=require('../dist/access-tokens/verify-marketplace-access-token.js');
    const signingKey={kid:'isolated-login-test',...require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048})};
    const localSigner={sign:input=>signMarketplaceAccessToken(input,signingKey)};
    const previousIssuer=process.env.AUTH_ACCESS_TOKEN_ISSUER;process.env.AUTH_ACCESS_TOKEN_ISSUER='urn:test:isolated-login';
    async function loginFixture({deferVerification=false,opaqueContext=false}={}){
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));
      const {AuthAdmissionNamespaceService}=require('../dist/sessions/auth-admission-namespace.service.js');
      const {AuthAdmissionReservationService}=require('../dist/sessions/auth-admission-reservation.service.js');
      const {AuthAdmissionConsumptionService}=require('../dist/sessions/auth-admission-consumption.service.js');
      const {AuthAdmissionVerificationService}=require('../dist/sessions/auth-admission-verification.service.js');
      const {CredentialsService}=require('../dist/credentials/credentials.service.js');
      const argon=require('argon2'),password='synthetic isolated login password';
      await pool.query('UPDATE "Account" SET "passwordHash"=$2 WHERE id=$1',[f.account,await argon.hash(password,{type:argon.argon2id,memoryCost:19456,timeCost:2,parallelism:1})]);
      const current=await new AuthAdmissionNamespaceService(database).current();
      const request={callerIssuer:caller+':issuance:'+randomUUID(),audience:'MARKETPLACE',contextBinding:opaqueContext?randomBytes(32).toString('base64url'):f.context,namespaceId:current.namespaceId,attemptComponent:randomUUID()};
      const reserved=await new AuthAdmissionReservationService(database).reserve(request);
      const admitted=await new AuthAdmissionConsumptionService(database).consume({...request,authorization:reserved.authorization});
      assert.equal(admitted.status,'ADMITTED');
      const binding={...request,attemptId:admitted.attemptId,verificationClaim:admitted.verificationClaim};
      let credentials;
      if(!deferVerification){
        await new AuthAdmissionVerificationService(database).start(binding);
        const validator=new CredentialsService(database);await validator.onModuleInit();
        credentials=await validator.validate({email:f.account+'@example.test',password});
      }
      const authority={async resolve(){return binding;},async requireCurrentPermission(){}};
      const reference={async resolve(){return binding;},async requireCurrentPermission(){}};
      return {f,binding,credentials,authority,reference,password};
    }
    const issuerService=(db,item,keys=localSigner)=>new MarketplaceLoginIssuanceService(new AuthAdmissionSessionService(db),keys,item.authority);
    try{
      await check('access-only issuance commits a verifiable RSA token with session and attempt; duplicates do not replay it',async()=>{
        const item=await loginFixture(),service=issuerService(database,item);
        await assert.rejects(()=>new MarketplaceLoginIssuanceService(new AuthAdmissionSessionService(database),localSigner,new MarketplaceLoginIssuanceAuthority()).issue(Symbol('fixture'),item.credentials),e=>e.getResponse().code==='AUTH_UNAVAILABLE');
        const result=await service.issue(Symbol('fixture'),item.credentials);
        const claims=verifyMarketplaceAccessToken(result.accessToken,process.env.AUTH_ACCESS_TOKEN_ISSUER,signingKey);
        assert.equal(claims.sid,result.sessionId);
        assert.ok(result.accessExpiresAt<=result.sessionExpiresAt);assert.equal('refreshToken' in result,false);
        await assert.rejects(()=>service.issue(Symbol('fixture'),item.credentials),e=>e.getStatus()===409);
        assert.equal((await pool.query('SELECT count(*)::integer AS n FROM "AuthSession" WHERE "loginAttemptId"=$1',[item.binding.attemptId])).rows[0].n,1);
        const refs=new MarketplaceLoginReferenceService(database,item.reference,new AuthSessionRecoveryService(database));
        const metadata=await refs.lookup(Symbol('fixture'),item.binding.attemptId);
        assert.equal(metadata.session.validity,'VALID');assert.equal(JSON.stringify(metadata).includes(result.accessToken),false);
        await refs.logout(Symbol('fixture'),item.binding.attemptId);assert.equal((await refs.lookup(Symbol('fixture'),item.binding.attemptId)).session.validity,'INVALID');
      });
      await check('signing, grant, expiry and transaction failures return no token and roll back session/attempt writes',async()=>{
        const {ForbiddenException}=require('@nestjs/common');
        for(const mode of ['sign','grant','expiry','rollback','uncertain']){
          const item=await loginFixture();let db=database,keys=localSigner;
          if(mode==='sign')keys={sign(){throw new Error('synthetic signer failure');}};
          if(mode==='grant')item.authority.requireCurrentPermission=async()=>{throw new ForbiddenException();};
          if(mode==='expiry')keys={sign(input){return {...localSigner.sign(input),accessExpiresAt:new Date(Date.now()-1000)};}};
          if(mode==='rollback')db={client:{$transaction:run=>database.client.$transaction(async tx=>{await run(tx);throw new Error('synthetic transaction rollback');})}};
          if(mode==='uncertain')db={client:{$transaction:async run=>{await database.client.$transaction(run);throw new Error('synthetic lost acknowledgement');}}};
          await assert.rejects(()=>issuerService(db,item,keys).issue(Symbol('fixture'),item.credentials),e=>e.getStatus()===(mode==='grant'?403:mode==='expiry'?409:503));
          const count=(await pool.query('SELECT count(*)::integer AS n FROM "AuthSession" WHERE "loginAttemptId"=$1',[item.binding.attemptId])).rows[0].n;
          assert.equal(count,mode==='uncertain'?1:0);
          assert.equal((await pool.query('SELECT state FROM "AuthLoginAttempt" WHERE id=$1',[item.binding.attemptId])).rows[0].state,mode==='uncertain'?'COMMITTED':'ADMITTED');
          if(mode==='uncertain'){
            const refs=new MarketplaceLoginReferenceService(database,item.reference,new AuthSessionRecoveryService(database));
            assert.equal((await refs.lookup(Symbol('fixture'),item.binding.attemptId)).attemptState,'COMMITTED');
            await refs.logout(Symbol('fixture'),item.binding.attemptId);
          }
        }
      });
      await check('signed issuance and terminal logout serialize in both actual PostgreSQL commit orders',async()=>{
        for(const mode of ['issuance-first','logout-first']){
          const item=await loginFixture();let ready,release;
          const entered=new Promise(r=>{ready=r;}),gate=new Promise(r=>{release=r;});
          const held={client:{$transaction:run=>database.client.$transaction(async tx=>{
            const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;const result=await run(tx);ready(pid);await gate;return result;
          },{timeout:15000})}};
          const issue=db=>issuerService(db,item).issue(Symbol('fixture'),item.credentials);
          const logout=db=>new MarketplaceLoginReferenceService(db,item.reference,new AuthSessionRecoveryService(db)).logout(Symbol('fixture'),item.binding.attemptId);
          const first=(mode==='issuance-first'?issue(held):logout(held)).then(value=>({value}),error=>{ready(null);return {error};});
          const pid=await entered;assert.ok(pid);
          const second=(mode==='issuance-first'?logout(database):issue(database)).then(value=>({value}),error=>({error}));
          try{let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[pid])).rows[0];if(waiter)break;await delay(20);}
            assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});
          }finally{release();}
          const [one,two]=await Promise.all([first,second]);assert.equal(one.error,undefined);
          if(mode==='issuance-first'){assert.equal(two.error,undefined);assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[one.value.sessionId])).rows[0].revokedAt);}
          else {assert.ok(two.error);assert.equal((await pool.query('SELECT count(*)::integer AS n FROM "AuthSession" WHERE "loginAttemptId"=$1',[item.binding.attemptId])).rows[0].n,0);}
        }
      });
      const {MarketplaceLoginWorkflowService}=require('../dist/sessions/marketplace-login-workflow.service.js');
      const {AuthAdmissionVerificationService}=require('../dist/sessions/auth-admission-verification.service.js');
      const {CredentialsService}=require('../dist/credentials/credentials.service.js');
      async function workflow(item,{verificationDb=database,issuanceDb=database}={}){
        const validator=new CredentialsService(database);await validator.onModuleInit();let checks=0;
        const original=validator.validate.bind(validator);validator.validate=async input=>{checks++;return original(input);};
        const authority={...item.authority,async requireVerificationPermission(){}};
        const service=new MarketplaceLoginWorkflowService(new AuthAdmissionVerificationService(verificationDb),validator,
          new AuthAdmissionSessionService(issuanceDb),localSigner,authority);
        return {service,checks:()=>checks};
      }
      await check('one-time login workflow verifies outside locks once and supports metadata/logout without credential replay',async()=>{
        const item=await loginFixture({deferVerification:true}),w=await workflow(item);
        const input={email:item.f.account+'@example.test',password:item.password};
        const result=await w.service.login(Symbol('fixture'),input);assert.equal(w.checks(),1);
        assert.equal(verifyMarketplaceAccessToken(result.accessToken,process.env.AUTH_ACCESS_TOKEN_ISSUER,signingKey).sid,result.sessionId);
        await assert.rejects(()=>w.service.login(Symbol('fixture'),input),e=>e.getStatus()===409);assert.equal(w.checks(),1);
        const refs=new MarketplaceLoginReferenceService(database,item.reference,new AuthSessionRecoveryService(database));
        assert.equal((await refs.lookup(Symbol('fixture'),item.binding.attemptId)).session.validity,'VALID');
        await refs.logout(Symbol('fixture'),item.binding.attemptId);assert.equal((await refs.lookup(Symbol('fixture'),item.binding.attemptId)).session.validity,'INVALID');
      });
      await check('invalid credentials and uncertain start/issuance never repeat password work or authorize replacement',async()=>{
        for(const mode of ['invalid','uncertain-start','uncertain-issuance']){
          const item=await loginFixture({deferVerification:true});
          const uncertain={client:{$transaction:async run=>{await database.client.$transaction(run);throw new Error('synthetic lost commit acknowledgement');}}};
          const w=await workflow(item,{verificationDb:mode==='uncertain-start'?uncertain:database,issuanceDb:mode==='uncertain-issuance'?uncertain:database});
          const input={email:item.f.account+'@example.test',password:mode==='invalid'?'wrong synthetic password':item.password};
          await assert.rejects(()=>w.service.login(Symbol('fixture'),input),e=>e.getStatus()===(mode==='invalid'?401:503));
          assert.equal(w.checks(),mode==='uncertain-start'?0:1);
          const before=w.checks();await assert.rejects(()=>w.service.login(Symbol('fixture'),{...input,password:item.password}),e=>e.getStatus()===409);assert.equal(w.checks(),before);
          assert.ok((await pool.query('SELECT "verificationStartedAt" FROM "AuthLoginAttempt" WHERE id=$1',[item.binding.attemptId])).rows[0].verificationStartedAt);
          assert.equal((await pool.query('SELECT count(*)::integer AS n FROM "AuthSession" WHERE "loginAttemptId"=$1',[item.binding.attemptId])).rows[0].n,mode==='uncertain-issuance'?1:0);
          await new MarketplaceLoginReferenceService(database,item.reference,new AuthSessionRecoveryService(database)).logout(Symbol('fixture'),item.binding.attemptId);
        }
      });
      await check('competing workflow replicas spend one verification claim with an observed database lock wait',async()=>{
        const item=await loginFixture({deferVerification:true});let ready,release;
        const entered=new Promise(r=>{ready=r;}),gate=new Promise(r=>{release=r;});
        const held={client:{$transaction:run=>database.client.$transaction(async tx=>{
          const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;await run(tx);ready(pid);await gate;
        },{timeout:15000})}};
        const one=await workflow(item,{verificationDb:held}),two=await workflow(item);
        const input={email:item.f.account+'@example.test',password:item.password};
        const first=one.service.login(Symbol('fixture'),input).then(value=>({value}),error=>{ready(null);return {error};});
        const pid=await entered;assert.ok(pid);
        const second=two.service.login(Symbol('fixture'),input).then(value=>({value}),error=>({error}));
        try{let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[pid])).rows[0];if(waiter)break;await delay(20);}
          assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});assert.equal(one.checks()+two.checks(),0);
        }finally{release();}
        const [firstResult,secondResult]=await Promise.all([first,second]);assert.equal(firstResult.error,undefined);assert.equal(secondResult.error.getStatus(),409);
        assert.equal(one.checks()+two.checks(),1);
        assert.equal((await pool.query('SELECT count(*)::integer AS n FROM "AuthSession" WHERE "loginAttemptId"=$1',[item.binding.attemptId])).rows[0].n,1);
      });

      const phase3PreviousNodeEnv=process.env.NODE_ENV;process.env.NODE_ENV='test';
      try{
       const codec=require('../dist/phase3/payload-proof-v1.js'),{PayloadAuthorityService}=require('../dist/phase3/payload-authority.service.js'),{phase3Config}=require('../dist/phase3/phase3-config.js');
       const phase3Epoch=randomUUID(),phase3Keys=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048}),commitmentKey=randomBytes(32);
       const phase3Cfg=phase3Config({NODE_ENV:'test',AUTH_PHASE3_ENABLED:'true',AUTH_PHASE3_PROFILE:'LOCAL_REVIEWED_V1',AUTH_PHASE3_PUBLIC_ORIGIN:'https://localhost:18444'});
       await pool.query('UPDATE "AuthPhase3Control" SET enabled=true,"restoreEpoch"=$1,origin=$2,"retainedLimit"=10000',[phase3Epoch,phase3Cfg.origin]);
       async function proofFixture({action='REQUEST_PASSWORD_RESET',stage='PAYLOAD',payload={email:'synthetic@example.test'},binding,proofChanges={}}={}){
        const now=Date.now(),issuer=binding?.callerIssuer??'urn:test:phase3-bff:'+randomUUID(),registration={issuer,subject:issuer,audience:'urn:test:phase3-auth',keyId:'payload-rsa-v1',publicKey:phase3Keys.publicKey,commitmentKeyId:'commitment-v1',commitmentKey};
        const admission=binding?{namespaceId:binding.namespaceId,epoch:(await pool.query('SELECT epoch FROM "AuthAdmissionNamespace" WHERE id=$1',[binding.namespaceId])).rows[0].epoch,attemptComponent:binding.attemptComponent,attemptId:binding.attemptId}:null;
        const proof=codec.createPayloadProof({version:codec.payloadProofVersion,stage,callerIssuer:issuer,serviceAudience:registration.audience,application:'MARKETPLACE',contextBinding:binding?.contextBinding??randomBytes(32).toString('base64url'),bffEpoch:randomBytes(32).toString('base64url'),operationId:randomUUID(),action,method:'POST',path:codec.proofPaths[action],deadline:now+25000,admission,...proofChanges},registration.commitmentKeyId,commitmentKey,payload);
        const signed=codec.signPayloadProof({issuer,subject:issuer,audience:registration.audience,keyId:registration.keyId,issuedAt:now-10,expiresAt:now+24000,nonce:randomBytes(16).toString('hex'),proof},phase3Keys.privateKey),id=randomUUID();
        await pool.query('INSERT INTO "AuthPhase3PayloadGrant"(id,version,issuer,subject,audience,"keyId","restoreEpoch",proof,"expiresAt") VALUES($1,1,$2,$2,$3,$4,$5,$6::jsonb,$7)',[id,issuer,registration.audience,registration.keyId,phase3Epoch,JSON.stringify(proof),new Date(now+30000)]);
        const authority=new PayloadAuthorityService(database,phase3Cfg,[registration],phase3Epoch,epoch=>assert.equal(epoch,phase3Epoch));return {id,issuer,registration,proof,signed,authority,payload};
       }
       await check('Phase3 registered proof admits exact payload once; unsigned equality and wrong issuer/key deny',async()=>{
        const f=await proofFixture();const evidence=await f.authority.admit(f.signed,f.payload,f.issuer);await f.authority.revalidate(evidence);
        await assert.rejects(()=>f.authority.admit(f.signed,f.payload,f.issuer));await assert.rejects(()=>f.authority.admit(f.proof,f.payload,f.issuer),e=>e.getStatus()===401);
        await assert.rejects(()=>f.authority.admit(f.signed,{email:'other@example.test'},f.issuer),e=>e.getStatus()===401);await assert.rejects(()=>f.authority.admit(f.signed,f.payload,'other-service'),e=>e.getStatus()===401);
        await assert.rejects(()=>f.authority.revalidate({...evidence}));
        assert.equal((await pool.query('SELECT count(*) FROM "AuthPhase3ProofReplay" WHERE "grantId"=$1',[f.id])).rows[0].count,'1');
       });
       await check('Phase3 grant revocation during actual C-lock wait denies proof admission without replay insertion',async()=>{
        const f=await proofFixture(),blocker=await pool.connect();let pending;
        try{
         await blocker.query('BEGIN');await blocker.query('SELECT id FROM "AuthAdmissionControl" WHERE id=$1 FOR UPDATE',['admission']);pending=f.authority.admit(f.signed,f.payload,f.issuer).then(value=>({value}),error=>({error}));
         let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[blocker.processID])).rows[0];if(waiter)break;await delay(10);}assert.ok(waiter);
         await blocker.query('UPDATE "AuthPhase3PayloadGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1',[f.id]);await blocker.query('COMMIT');assert.ok((await pending).error);
         assert.equal((await pool.query('SELECT count(*) FROM "AuthPhase3ProofReplay" WHERE "grantId"=$1',[f.id])).rows[0].count,'0');
        }finally{await blocker.query('ROLLBACK');blocker.release();if(pending)await pending;}
       });
       await check('Phase3 current evidence rejects later revocation and retains uncertain admission history',async()=>{
        const f=await proofFixture(),evidence=await f.authority.admit(f.signed,f.payload,f.issuer);
        await transaction(c=>c.query('UPDATE "AuthPhase3PayloadGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1',[f.id]));await assert.rejects(()=>f.authority.revalidate(evidence));
        const g=await proofFixture(),lostDb={client:{$transaction:async run=>{await database.client.$transaction(run);throw Error('synthetic lost proof-admission ACK');}}};
        const lost=new PayloadAuthorityService(lostDb,phase3Cfg,[g.registration],phase3Epoch,()=>{});await assert.rejects(()=>lost.admit(g.signed,g.payload,g.issuer));await assert.rejects(()=>g.authority.admit(g.signed,g.payload,g.issuer));
        assert.equal((await pool.query('SELECT count(*) FROM "AuthPhase3ProofReplay" WHERE "grantId"=$1',[g.id])).rows[0].count,'1');await assert.rejects(()=>pool.query('DELETE FROM "AuthPhase3PayloadGrant" WHERE id=$1',[g.id]));
       });
       await check('Phase3 accepting Auth ports use real service signatures, one verification claim, credentials and session persistence',async()=>{
        const item=await loginFixture({deferVerification:true,opaqueContext:true}),payload={email:item.f.account+'@example.test',password:item.password};
        const f=await proofFixture({action:'LOGIN',stage:'VERIFICATION',payload,binding:item.binding});
        const {AssertionAdmissionService}=require('../dist/service-auth/assertion-admission.service.js'),{AssertionReplayService}=require('../dist/service-auth/assertion-replay.service.js'),{validateServiceAssertion}=require('../dist/service-auth/assertion-validator.js'),{createPhase3AuthPorts}=require('../dist/phase3/phase3-auth-ports.js');
        const trusted=new Map([[f.issuer,{issuer:f.issuer,subject:f.issuer,audience:'urn:test:auth:service',keys:new Map([['svc-v1',phase3Keys.publicKey]])}]]);
        const admission=new AssertionAdmissionService({validate:token=>validateServiceAssertion(token,trusted)},new AssertionReplayService(database));
        const serviceToken=()=>{const now=Math.floor(Date.now()/1000),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),input=enc({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid:'svc-v1'})+'.'+enc({iss:f.issuer,sub:f.issuer,aud:'urn:test:auth:service',iat:now,exp:now+30,jti:randomBytes(16).toString('hex')});return input+'.'+require('node:crypto').sign('sha256',Buffer.from(input),phase3Keys.privateKey).toString('base64url');};
        const validator=new CredentialsService(database);await validator.onModuleInit();let checks=0;const original=validator.validate.bind(validator);validator.validate=async input=>{checks++;return original(input);};
        const keys={...localSigner,verifyMarketplaceToken:token=>verifyMarketplaceAccessToken(token,process.env.AUTH_ACCESS_TOKEN_ISSUER,signingKey)};
        const ports=createPhase3AuthPorts({config:phase3Cfg,database,admission,callerIssuer:f.issuer,payloadAuthority:f.authority,credentials:validator,keys,emailVerification:{}});
        const serviceProof=serviceToken(),result=await ports.login(serviceProof,f.signed,item.binding,payload);assert.equal(checks,1);assert.ok(result.accessToken);
        assert.equal((await ports.session(serviceToken(),result.accessToken)).sessionId,result.sessionId);await assert.rejects(()=>ports.login(serviceProof,f.signed,item.binding,payload));assert.equal(checks,1);
        await assert.rejects(()=>ports.login(serviceToken(),f.signed,item.binding,payload));assert.equal(checks,1);
        assert.equal((await pool.query('SELECT count(*) FROM "AuthSession" WHERE "loginAttemptId"=$1',[item.binding.attemptId])).rows[0].count,'1');
       });
       await check('Phase3 email verification rechecks local authority and consumes the exact token atomically',async()=>{
        const token=randomBytes(32).toString('hex'),account=randomUUID(),email=account+'@example.test';
        await pool.query('INSERT INTO "Account"(id,email,"emailNormalized","passwordHash",status,"updatedAt") VALUES($1,$2,$2,$3,$4,now())',[account,email,'synthetic-unused-hash','PENDING_VERIFICATION']);
        await pool.query('INSERT INTO "EmailVerificationToken"(id,"accountId","emailNormalized","tokenHash","expiresAt") VALUES($1,$2,$3,$4,now()+make_interval(mins=>30))',[randomUUID(),account,email,createHash('sha256').update(token).digest('hex')]);
        const f=await proofFixture({action:'VERIFY_EMAIL',payload:{token}}),{EmailVerificationService}=require('../dist/email-verification/email-verification.service.js'),{createPhase3AuthPorts}=require('../dist/phase3/phase3-auth-ports.js');
        // Service admission here is a labelled per-test boundary; the preceding
        // login/session group exercises actual service signatures and replay.
        const ports=createPhase3AuthPorts({config:phase3Cfg,database,admission:{execute:(_token,allowed,run)=>{assert.ok(allowed(f.issuer));return run(f.issuer);}},callerIssuer:f.issuer,payloadAuthority:f.authority,credentials:{},keys:{},emailVerification:new EmailVerificationService(database)});
        assert.equal((await ports.verifyEmail('fixture-admission',f.signed,{token})).status,'VERIFIED');assert.equal((await pool.query('SELECT status FROM "Account" WHERE id=$1',[account])).rows[0].status,'ACTIVE');
        await assert.rejects(()=>ports.verifyEmail('fixture-admission',f.signed,{token}));
       });
       await check('Phase3 RECORD uses the exact proof per invocation without account lookup or worker-grant reuse',async()=>{
        const {createPhase3ResetRecord}=require('../dist/phase3/phase3-reset-record.js');
        for(const email of ['known-record-fixture@example.test','absent-record-fixture@example.test']){
         if(email.startsWith('known'))await pool.query('INSERT INTO "Account"(id,email,"emailNormalized","passwordHash",status,"updatedAt") VALUES($1,$2,$2,$3,$4,now())',[randomUUID(),email,'synthetic-not-used','ACTIVE']);
         const f=await proofFixture({payload:{email}}),e=await f.authority.admit(f.signed,f.payload,f.issuer);
         const record=createPhase3ResetRecord({database,authority:f.authority,rateKeyId,rateKey,requestKeyId,requestKey,assertReady(){},trustedClientIp:()=>Promise.resolve('192.0.2.78')});
         assert.deepEqual(await record(e,email,{trustedFixture:true},new AbortController().signal),{status:'RESET_REQUEST_ACCEPTED'});
         const row=(await pool.query('SELECT * FROM "PasswordResetRequest" WHERE "callerIssuer"=$1 AND "operationId"=$2',[f.issuer,f.proof.operationId])).rows[0];assert.equal(row.state,'PENDING');assert.ok(!JSON.stringify(row).includes(email));
         await assert.rejects(()=>queue.claim(e,f.proof.operationId));
        }
       });
       await check('Phase3 reset worker uses real queue/issuance and scoped Notification HTTP fixture without reissuing',async()=>{
        const {Phase3ResetWorker}=require('../dist/phase3/reset-worker.js'),{ResetNotificationClient}=require('../dist/credentials/reset-notification.client.js'),{PasswordResetV1Service}=require('../dist/credentials/password-reset-v1.service.js');
        const b=rateBinding('192.0.2.77'),account=await transaction(c=>fixture(c,{withoutFamily:true})),email=account.account+'@example.test';await rate.admit(b,email);await queue.record(b,{operationId:b.operationId,email},new AbortController().signal);
        let requestBody,notification,assertions=0;const server=require('node:http').createServer((req,res)=>{const parts=[];req.on('data',p=>parts.push(p));req.on('end',()=>{res.setHeader('content-type','application/json');if(req.method==='POST'&&req.url==='/internal/v1/notifications/password-reset'){requestBody=JSON.parse(Buffer.concat(parts).toString());notification={notificationId:randomUUID(),requestId:b.operationId,status:'QUEUED',deliveryOutcome:'NOT_SENT',expiresAt:requestBody.expiresAt,attempts:0,cancellationRequested:false};res.statusCode=202;}else if(req.method==='POST'){notification={...notification,status:'CANCELLED',cancellationRequested:true};}res.end(JSON.stringify(notification));});});
        await new Promise(r=>server.listen(0,'127.0.0.1',r));
        try{
         const cfg={...phase3Cfg,workerEnabled:true,resetPath:'/explicit-reset-fixture',verificationPath:'/explicit-verify-fixture',pollMs:100};
         const notifications=new ResetNotificationClient('http://127.0.0.1:'+server.address().port,{assertCurrent(binding){assert.ok(['SUBMIT_PASSWORD_RESET','READ_NOTIFICATION','CANCEL_NOTIFICATION'].includes(binding.action));assert.equal(binding.requestId,b.operationId);},assertion:()=>Promise.resolve('fixture.'+(++assertions)+'.signature')},cfg.origin,cfg.resetPath,true);
         const issuer=new PasswordResetV1Service(database,{resolve:proof=>{assert.equal(proof.accountId,account.account);return Promise.resolve({accountId:account.account,callerIssuer:b.callerIssuer});},requireCurrent:()=>Promise.resolve()});
         const worker=new Phase3ResetWorker(cfg,queue,issuer,notifications,{assertReady(){},discover:()=>Promise.resolve([{callerIssuer:b.callerIssuer,operationId:b.operationId}]),proof:()=>Promise.resolve(b),issueProof:(_w,accountId)=>Promise.resolve({accountId}),eligibleAccount:async(_w,recipient)=>{const row=await database.client.account.findUnique({where:{emailNormalized:recipient}});return row?.status==='ACTIVE'?row.id:null;}});
         const before=(await pool.query('SELECT count(*) FROM "PasswordResetProof" WHERE "accountId"=$1',[account.account])).rows[0].count;
         await worker.tick();assert.equal(requestBody.requestId,b.operationId);assert.equal(new URL(requestBody.resetUrl).origin,'https://localhost:18444');assert.ok(new URL(requestBody.resetUrl).hash.startsWith('#gpr1.'));
         assert.equal((await pool.query('SELECT state FROM "PasswordResetRequest" WHERE "operationId"=$1',[b.operationId])).rows[0].state,'DONE');await worker.tick();
         assert.equal(Number((await pool.query('SELECT count(*) FROM "PasswordResetProof" WHERE "accountId"=$1',[account.account])).rows[0].count),Number(before)+1);
         assert.equal((await worker.lookup({callerIssuer:b.callerIssuer,operationId:b.operationId})).requestId,b.operationId);await worker.cancel({callerIssuer:b.callerIssuer,operationId:b.operationId},notification.notificationId);assert.equal(notification.cancellationRequested,true);await worker.onModuleDestroy();
        }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
       });

       await check('Local Phase3 register receiver enforces exact payload and current authority before pending-account commit',async()=>{
        const payload={email:randomUUID()+'@example.test',password:'Synthetic registration password 123!'};
        const f=await proofFixture({action:'REGISTER',payload}),{createPhase3AuthPorts}=require('../dist/phase3/phase3-auth-ports.js');
        const ports=createPhase3AuthPorts({config:phase3Cfg,database,admission:{execute:(_t,allowed,run)=>{assert.ok(allowed(f.issuer));return run(f.issuer);}},callerIssuer:f.issuer,payloadAuthority:f.authority,credentials:{},keys:{},emailVerification:{}});
        const result=await ports.register('fixture-service-admission',f.signed,payload);
        assert.equal(result.status,'PENDING_VERIFICATION');const row=await database.client.account.findUnique({where:{id:result.id}});assert.ok(await require('argon2').verify(row.passwordHash,payload.password));
        assert.equal((await pool.query('SELECT count(*) FROM "AuthSession" WHERE "accountId"=$1',[result.id])).rows[0].count,'0');
        await assert.rejects(()=>ports.register('fixture-service-admission',f.signed,payload));
       });
       await check('Local registration atomically issues one verification token and submits only after confirmed commit',async()=>{
        const {attachLocalAuth}=require('../dist/phase3/app-local-host.js');
        const context={database,config:phase3Cfg,admission:{},credentials:{},keys:{},emailVerification:{}};
        await assert.rejects(()=>attachLocalAuth(context,()=>({auth:context})),error=>error.message==='Restricted local Auth LOGIN required');
        const payload={email:randomUUID()+'@example.test',password:'Synthetic registration password 123!'},f=await proofFixture({action:'REGISTER',payload});
        const {createVerificationRegistration}=require('../dist/phase3/verification-registration.js'),{createPhase3AuthPorts}=require('../dist/phase3/phase3-auth-ports.js');
        let submitted,issues=0;const registerDelivery=createVerificationRegistration(database,f.authority,{requireIssue:async(e,account,tx)=>{assert.equal(e.issuer,f.issuer);assert.equal((await tx.account.findUnique({where:{id:account}})).status,'PENDING_VERIFICATION');issues++;},notifications:{submit:async input=>{submitted=input;assert.equal((await pool.query('SELECT count(*) FROM "EmailVerificationToken" WHERE "emailNormalized"=$1',[payload.email])).rows[0].count,'1');return {};}}});
        const ports=createPhase3AuthPorts({config:phase3Cfg,database,admission:{execute:(_t,_a,run)=>run(f.issuer)},callerIssuer:f.issuer,payloadAuthority:f.authority,credentials:{},keys:{},emailVerification:{},registerDelivery});
        const result=await ports.register('fixture-service-admission',f.signed,payload);assert.equal(result.status,'PENDING_VERIFICATION');assert.equal(issues,2);assert.equal(submitted.requestId,f.proof.operationId);
        const raw=new URLSearchParams(new URL(submitted.verificationUrl).hash.slice(1)).get('token');assert.match(raw,/^[0-9a-f]{64}$/);assert.equal(new URL(submitted.verificationUrl).pathname,'/verify-email');
        const stored=(await pool.query('SELECT * FROM "EmailVerificationToken" WHERE "accountId"=$1',[result.id])).rows[0];assert.equal(stored.tokenHash,createHash('sha256').update(raw).digest('hex'));assert.ok(!JSON.stringify(stored).includes(raw));
        const {EmailVerificationService}=require('../dist/email-verification/email-verification.service.js');assert.equal((await new EmailVerificationService(database).verify(raw)).status,'VERIFIED');await assert.rejects(()=>new EmailVerificationService(database).verify(raw));
       });
       await check('Local Phase3 reset-confirm receiver consumes v1 once, denies superseded tokens and invalidates old sessions',async()=>{
        const target=await transaction(c=>fixture(c,{withoutFamily:true})),email=target.account+'@example.test';
        const {PasswordResetV1Service}=require('../dist/credentials/password-reset-v1.service.js'),{createPhase3AuthPorts}=require('../dist/phase3/phase3-auth-ports.js');
        // Issuance authority is an explicit fixture here; local worker grants are
        // exercised separately below with the real concrete adapter.
        let caller;const issuer=new PasswordResetV1Service(database,{resolve:()=>Promise.resolve({accountId:target.account,callerIssuer:caller}),requireCurrent:()=>Promise.resolve()});
        const first=await proofFixture({action:'CONFIRM_PASSWORD_RESET',payload:{token:'gpr1.'+randomBytes(32).toString('base64url'),newPassword:'Synthetic new password 123!'}});caller=first.issuer;
        const old=await issuer.issue({}),issued=await issuer.issue({});
        const build=async(token)=>{const payload={token,newPassword:'Synthetic new password 123!'},f=await proofFixture({action:'CONFIRM_PASSWORD_RESET',payload});
         // Fixture uses the same registered BFF caller for issuance + consumption.
         // Recreate its registration/grant with exact caller rather than identifiers-as-authority.
         await pool.query('UPDATE "AuthPhase3PayloadGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1',[f.id]);
         const now=Date.now(),reg={...f.registration,issuer:caller,subject:caller},proof=codec.createPayloadProof({...f.proof,callerIssuer:caller,deadline:now+25000},reg.commitmentKeyId,commitmentKey,payload);
         const signed=codec.signPayloadProof({issuer:caller,subject:caller,audience:reg.audience,keyId:reg.keyId,issuedAt:now-5,expiresAt:now+24000,nonce:randomBytes(16).toString('hex'),proof},phase3Keys.privateKey);
         await pool.query('INSERT INTO "AuthPhase3PayloadGrant"(id,version,issuer,subject,audience,"keyId","restoreEpoch",proof,"expiresAt") VALUES($1,1,$2,$2,$3,$4,$5,$6::jsonb,$7)',[randomUUID(),caller,reg.audience,reg.keyId,phase3Epoch,JSON.stringify(proof),new Date(now+30000)]);
         const authority=new PayloadAuthorityService(database,phase3Cfg,[reg],phase3Epoch,epoch=>assert.equal(epoch,phase3Epoch));
         return {payload,signed,ports:createPhase3AuthPorts({config:phase3Cfg,database,admission:{execute:(_t,_a,run)=>run(caller)},callerIssuer:caller,payloadAuthority:authority,credentials:{},keys:{},emailVerification:{}})};
        };
        const superseded=await build(old.token);await assert.rejects(()=>superseded.ports.confirmReset('fixture',superseded.signed,superseded.payload),e=>e.getResponse().code==='INVALID_RESET_TOKEN');
        const accepted=await build(issued.token);assert.equal((await accepted.ports.confirmReset('fixture',accepted.signed,accepted.payload)).status,'PASSWORD_RESET_COMPLETE');
        assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[target.session])).rows[0].revokedAt);
        assert.equal((await database.client.account.findUnique({where:{id:target.account}})).credentialVersion,2);
        const used=await build(issued.token);await assert.rejects(()=>used.ports.confirmReset('fixture',used.signed,used.payload),e=>e.getResponse().code==='INVALID_RESET_TOKEN');
       });
       const localFs=require('node:fs'),localPath=require('node:path'),localOs=require('node:os'),localDir=localFs.mkdtempSync(localPath.join(localOs.tmpdir(),'auth-local-host-pg-'));
       try{
        const {LocalRestoreControl}=require('../dist/phase3/local-control.js'),{createLocalResetWorker}=require('../dist/phase3/local-reset-worker.js');
        const workerIssuer='urn:test:independent-local-worker',controlPath=localPath.join(localDir,'control.json');
        let protectedRecord;
        function publishControl(changes={}){const now=Date.now();protectedRecord={version:'GIGZLK_LOCAL_AUTH_CONTROL_V1',issuer:'urn:test:external-operator',audience:'urn:test:local-auth',epoch:phase3Epoch,revision:1,enabled:true,issuedAt:now-5,expiresAt:now+29000,grants:[],...changes};const bytes=Buffer.from(JSON.stringify(protectedRecord));localFs.writeFileSync(controlPath,JSON.stringify({payload:bytes.toString('base64url'),signature:require('node:crypto').sign('RSA-SHA256',bytes,phase3Keys.privateKey).toString('base64url')}));}
        publishControl();const control=new LocalRestoreControl({path:controlPath,publicKey:phase3Keys.publicKey,issuer:protectedRecord.issuer,audience:protectedRecord.audience,epoch:phase3Epoch,revision:1});
        const workerCfg={...phase3Cfg,workerEnabled:true,resetPath:'/password-reset',verificationPath:'/verify-email',pollMs:1000};
        async function workerFixture(){const work=rateBinding('192.0.2.'+(90+Math.floor(Math.random()*50))),target=await transaction(c=>fixture(c,{withoutFamily:true})),email=target.account+'@example.test';await rate.admit(work,email);await queue.record(work,{operationId:work.operationId,email},new AbortController().signal);
         const expiry=Date.now()+28000,grants=['DISCOVER','CLAIM','SETTLE','LOOKUP_ACCOUNT','ISSUE'].map(action=>({id:randomUUID(),version:1,workerIssuer,action,callerIssuer:work.callerIssuer,operationId:work.operationId,accountId:action==='ISSUE'?target.account:null,expiresAt:expiry,revoked:false}));publishControl({grants});return {work,target,email,grants};}
        function localWorker(notifications,db=database){return createLocalResetWorker({database:db,config:workerCfg,control,workerIssuer,requestKeyId,requestKey,notifications,assertNotificationReady(){}});}
        const forbiddenNotification={submit:()=>{throw Error('No notification expected');},lookup:()=>{throw Error();},cancel:()=>{throw Error();}};
        await check('Local Phase3 concrete DISCOVER CLAIM ISSUE SETTLE adapters retain one operation and raw token fragment',async()=>{
         const f=await workerFixture();let sent,submitCount=0;const notifications={...forbiddenNotification,submit:async input=>{sent=input;submitCount++;return {requestId:input.requestId};}};
         const {worker}=localWorker(notifications);await worker.tick();assert.equal(worker.state().quarantined,false);assert.equal(submitCount,1);assert.equal(sent.requestId,f.work.operationId);assert.ok(sent.resetUrl.startsWith('https://localhost:18444/password-reset#gpr1.'));
         assert.equal((await pool.query('SELECT state FROM "PasswordResetRequest" WHERE "callerIssuer"=$1 AND "operationId"=$2',[f.work.callerIssuer,f.work.operationId])).rows[0].state,'DONE');
         assert.equal((await pool.query('SELECT count(*) FROM "AuthPhase3ResetIssue" WHERE "operationId"=$1',[f.work.operationId])).rows[0].count,'1');await worker.tick();assert.equal(submitCount,1);await worker.onModuleDestroy();
        });
        await check('Local Phase3 CLAIM grant revoked during a real control-row wait denies transition and issuance',async()=>{
         const f=await workerFixture(),blocker=await pool.connect();let n=0,entered;const ready=new Promise(r=>entered=r);
         const db={client:{$transaction:async run=>{if(++n===2){await blocker.query('BEGIN');await blocker.query('SELECT id FROM "AuthAdmissionControl" WHERE id=$1 FOR UPDATE',['admission']);entered();}return database.client.$transaction(run);}}};
         const {worker}=localWorker(forbiddenNotification,db),pending=worker.tick();
         try{
          await ready;let waiter;const until=Date.now()+1800;
          while(Date.now()<until){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[blocker.processID])).rows[0];if(waiter)break;await delay(10);}
          assert.ok(waiter,'real CLAIM control wait observed before revocation');
          publishControl({grants:f.grants.map(g=>g.action==='CLAIM'?{...g,revoked:true}:g)});await blocker.query('COMMIT');await pending;
         }finally{await blocker.query('ROLLBACK');blocker.release();await pending;}
         assert.equal(worker.state().quarantined,true);assert.equal((await pool.query('SELECT state FROM "PasswordResetRequest" WHERE "operationId"=$1',[f.work.operationId])).rows[0].state,'PENDING');
         assert.equal((await pool.query('SELECT count(*) FROM "AuthPhase3ResetIssue" WHERE "operationId"=$1',[f.work.operationId])).rows[0].count,'0');await worker.onModuleDestroy();
        });
        await check('Local Phase3 uncertain delivery preserves issue reservation and never retries issuance after adapter restart',async()=>{
         const f=await workerFixture(),{worker}=localWorker({...forbiddenNotification,submit:async()=>{throw Error('lost notification acknowledgement');}});
         await worker.tick();assert.equal(worker.state().quarantined,true);assert.equal((await pool.query('SELECT state FROM "PasswordResetRequest" WHERE "operationId"=$1',[f.work.operationId])).rows[0].state,'UNCERTAIN');
         const restarted=localWorker(forbiddenNotification);await restarted.worker.tick();await assert.rejects(()=>restarted.bindings.issueProof(f.work,f.target.account));
         assert.equal((await pool.query('SELECT count(*) FROM "PasswordResetProof" WHERE "accountId"=$1',[f.target.account])).rows[0].count,'1');
         await assert.rejects(()=>pool.query('DELETE FROM "AuthPhase3ResetIssue" WHERE "operationId"=$1',[f.work.operationId]));await worker.onModuleDestroy();await restarted.worker.onModuleDestroy();
        });
        await check('Local Phase3 restored application control cannot approve stale or revoked independent restore authority',async()=>{
         publishControl({epoch:randomUUID()});await assert.rejects(()=>database.client.$transaction(tx=>control.requireApplicationControl(tx)));
         publishControl({enabled:false});await assert.rejects(()=>database.client.$transaction(tx=>control.requireApplicationControl(tx)));
         publishControl();
         await pool.query('UPDATE "AuthPhase3Control" SET "restoreEpoch"=$1',[randomUUID()]);
         try{await assert.rejects(()=>database.client.$transaction(tx=>control.requireApplicationControl(tx)));}finally{await pool.query('UPDATE "AuthPhase3Control" SET "restoreEpoch"=$1',[phase3Epoch]);}
         await database.client.$transaction(tx=>control.requireApplicationControl(tx));
        });
       }finally{localFs.rmSync(localDir,{recursive:true,force:true});}
      }finally{if(phase3PreviousNodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=phase3PreviousNodeEnv;}
    }finally{if(previousIssuer===undefined)delete process.env.AUTH_ACCESS_TOKEN_ISSUER;else process.env.AUTH_ACCESS_TOKEN_ISSUER=previousIssuer;}
    const {AuthAdmissionFenceService,AuthAdmissionFenceAuthority}=require('../dist/sessions/auth-admission-fence.service.js');
    const {AuthAdmissionCancellationService}=require('../dist/sessions/auth-admission-cancellation.service.js');
    const {AuthAdmissionNamespaceService}=require('../dist/sessions/auth-admission-namespace.service.js');
    const {AuthAdmissionReservationService}=require('../dist/sessions/auth-admission-reservation.service.js');
    const {AuthAdmissionConsumptionService}=require('../dist/sessions/auth-admission-consumption.service.js');
    const {AuthAdmissionVerificationService}=require('../dist/sessions/auth-admission-verification.service.js');
    async function fenceBinding(){const ns=await new AuthAdmissionNamespaceService(database).current();return {
      ...ns,callerIssuer:'urn:test:admission-fence:'+randomUUID(),audience:'MARKETPLACE',contextBinding:randomUUID(),attemptComponent:randomUUID(),
    };}
    const fixtureGrant=()=>({workerIssuer:'urn:test:fence-worker',workerSubject:'synthetic-worker',serviceAudience:'urn:test:auth',
      grantIssuer:'urn:test:fence-grants',grantId:randomUUID(),grantVersion:1,action:'CANCEL_LOGIN',issuedAtMs:Date.now(),expiresAtMs:Date.now()+60000});
    const fenceAuthority=b=>({async resolve(){return {binding:b,grant:fixtureGrant()};},async requireCancellation(){}});
    const fenceService=(db,b,authority=fenceAuthority(b),limits={global:1000,perCaller:100})=>new AuthAdmissionFenceService(new AuthAdmissionCancellationService(db),authority,limits);
    await check('absent-reservation cancellation persists exact retained scope and rejects delayed or changed-binding admission',async()=>{
      const b=await fenceBinding(),service=fenceService(database,b);
      await assert.rejects(()=>fenceService(database,b,new AuthAdmissionFenceAuthority()).cancel(Symbol('fixture')),e=>e.getResponse().code==='AUTH_UNAVAILABLE');
      assert.deepEqual(await service.cancel(Symbol('fixture')),{...b,status:'AUTH_ADMISSION_CANCELLED'});
      await service.cancel(Symbol('fixture'));
      assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:b.namespaceId,attemptComponent:b.attemptComponent}}),1);
      await assert.rejects(()=>new AuthAdmissionReservationService(database).reserve(b),e=>e.getStatus()===503);
      await assert.rejects(()=>fenceService(database,{...b,contextBinding:'different'}).cancel(Symbol('fixture')),e=>e.getStatus()===409);
      await assert.rejects(()=>fenceService(database,{...b,callerIssuer:'urn:test:other'}).cancel(Symbol('fixture')),e=>e.getStatus()===409);
      await transaction(async c=>{
        await rejected(c,'23514',()=>c.query('DELETE FROM "AuthAdmissionCancellationFence" WHERE "namespaceId"=$1 AND "attemptComponent"=$2',[b.namespaceId,b.attemptComponent]));
        await rejected(c,'23514',()=>c.query('UPDATE "AuthAdmissionCancellationFence" SET "contextBinding"=\'other\' WHERE "namespaceId"=$1 AND "attemptComponent"=$2',[b.namespaceId,b.attemptComponent]));
        await rejected(c,'23503',()=>c.query('DELETE FROM "AuthAdmissionNamespace" WHERE id=$1',[b.namespaceId]));
        await rejected(c,'23503',()=>c.query('UPDATE "AuthAdmissionNamespace" SET epoch=$2 WHERE id=$1',[b.namespaceId,randomUUID()]));
        await rejected(c,'23514',()=>c.query('TRUNCATE "AuthAdmissionCancellationFence"'));
      });
    });
    await check('worker cancellation remains authorized after deadline and atomically fences/revokes consumed history',async()=>{
      const f=await transaction(c=>fixture(c,{withoutFamily:true}));const ns=(await pool.query('SELECT * FROM "AuthAdmissionNamespace" WHERE id=$1',[namespace])).rows[0];
      const b={namespaceId:namespace,epoch:ns.epoch,attemptComponent:(await pool.query('SELECT "attemptComponent" FROM "AuthAdmissionReservation" WHERE id=$1',[f.reservation])).rows[0].attemptComponent,
        callerIssuer:caller,audience:'MARKETPLACE',contextBinding:f.context};
      await assert.rejects(()=>new AuthAdmissionCancellationService(database).cancel(b),e=>e.getStatus()===409);
      const rolledBack={client:{$transaction:run=>database.client.$transaction(async tx=>{await run(tx);throw new Error('synthetic rollback');})}};
      await assert.rejects(()=>fenceService(rolledBack,b).cancel(Symbol('fixture')),e=>e.getStatus()===503);
      assert.equal((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt,null);
      assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:b.namespaceId,attemptComponent:b.attemptComponent}}),0);
      await fenceService(database,b).cancel(Symbol('fixture'));
      assert.equal((await pool.query('SELECT state FROM "AuthAdmissionReservation" WHERE id=$1',[f.reservation])).rows[0].state,'CANCELLED');
      assert.equal((await pool.query('SELECT state FROM "AuthLoginAttempt" WHERE id=$1',[f.attempt])).rows[0].state,'CANCELLED');
      assert.ok((await pool.query('SELECT "revokedAt" FROM "AuthSession" WHERE id=$1',[f.session])).rows[0].revokedAt);
    });
    await check('reservation, consumption and durable fencing serialize in both competing commit orders',async()=>{
      for(const mode of ['fence-before-reserve','reserve-before-fence','fence-before-consume','consume-before-fence','duplicate-fence']){
        const b=await fenceBinding();let authorization;
        if(mode.includes('consume'))authorization=(await new AuthAdmissionReservationService(database).reserve(b)).authorization;
        let ready,release;const entered=new Promise(r=>{ready=r;}),gate=new Promise(r=>{release=r;});
        const held={client:{$transaction:run=>database.client.$transaction(async tx=>{
          const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;const result=await run(tx);ready(pid);await gate;return result;
        },{timeout:15000})}};
        const reserve=db=>new AuthAdmissionReservationService(db).reserve(b);
        const consume=db=>new AuthAdmissionConsumptionService(db).consume({...b,authorization});
        const cancel=db=>fenceService(db,b).cancel(Symbol('fixture'));
        const first=(mode==='reserve-before-fence'?reserve(held):mode==='consume-before-fence'?consume(held):cancel(held)).then(value=>({value}),error=>{ready(null);return {error};});
        const pid=await entered;assert.ok(pid);
        const second=(mode==='fence-before-reserve'?reserve(database):mode==='fence-before-consume'?consume(database):cancel(database)).then(value=>({value}),error=>({error}));
        try{let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[pid])).rows[0];if(waiter)break;await delay(20);}
          assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});
        }finally{release();}
        const [one,two]=await Promise.all([first,second]);assert.equal(one.error,undefined);
        if(mode.startsWith('fence-before-'))assert.ok(two.error);else assert.equal(two.error,undefined);
        assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:b.namespaceId,attemptComponent:b.attemptComponent}}),1);
        if(mode==='consume-before-fence'){
          await assert.rejects(()=>new AuthAdmissionVerificationService(database).start({...b,attemptId:one.value.attemptId,verificationClaim:one.value.verificationClaim}),e=>e.getStatus()===409);
        }
      }
    });
    await check('stale recovery grants after observed lock waits cannot create fences or report success',async()=>{
      const {ForbiddenException}=require('@nestjs/common'),b=await fenceBinding();let allowed=true;
      const authority=fenceAuthority(b);authority.requireCancellation=async()=>{if(!allowed)throw new ForbiddenException();};
      const holder=await pool.connect();let pending;
      try{
        await holder.query('BEGIN');await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
        pending=fenceService(database,b,authority).cancel(Symbol('fixture')).then(value=>({value}),error=>({error}));
        let waiter;const deadline=Date.now()+4000;while(Date.now()<deadline){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[holder.processID])).rows[0];if(waiter)break;await delay(20);}
        assert.ok(waiter);await blocked({processID:waiter.pid},holder);allowed=false;await holder.query('COMMIT');
        assert.equal((await pending).error.getStatus(),403);
        assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:b.namespaceId,attemptComponent:b.attemptComponent}}),0);
      }finally{await holder.query('ROLLBACK');holder.release();if(pending)await pending;}
    });
    await check('uncertain fence commit preserves original identity; configured exhaustion denies only new evidence',async()=>{
      const b=await fenceBinding();const uncertain={client:{$transaction:async run=>{await database.client.$transaction(run);throw new Error('synthetic lost acknowledgement');}}};
      await assert.rejects(()=>fenceService(uncertain,b).cancel(Symbol('fixture')),e=>e.getStatus()===503);
      const full={global:1,perCaller:1};
      await fenceService(database,b,fenceAuthority(b),full).cancel(Symbol('fixture'));
      const other=await fenceBinding();await assert.rejects(()=>fenceService(database,other,fenceAuthority(other),full).cancel(Symbol('fixture')),e=>e.getStatus()===503);
      assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:other.namespaceId,attemptComponent:other.attemptComponent}}),0);
      await assert.rejects(()=>new AuthAdmissionReservationService(database).reserve(b),e=>e.getStatus()===503);
    });
    await check('two request-bound recovery grants for one scope remain independently revocable during a lock wait',async()=>{
      const {ForbiddenException}=require('@nestjs/common');const b=await fenceBinding();
      const firstGrant=fixtureGrant(),secondGrant={...firstGrant,grantId:randomUUID()};
      // Explicitly synthetic local grant registry, NOT a production migration.
      await pool.query(`CREATE TABLE review_worker_grant (id text PRIMARY KEY, issuer text NOT NULL, worker_issuer text NOT NULL,
        subject text NOT NULL, audience text NOT NULL, version integer NOT NULL, action text NOT NULL, resource jsonb NOT NULL,
        issued_ms bigint NOT NULL, expires_ms bigint NOT NULL, revoked boolean NOT NULL DEFAULT false)`);
      for(const grant of [firstGrant,secondGrant])await pool.query(`INSERT INTO review_worker_grant
        (id,issuer,worker_issuer,subject,audience,version,action,resource,issued_ms,expires_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [grant.grantId,grant.grantIssuer,grant.workerIssuer,grant.workerSubject,grant.serviceAudience,grant.grantVersion,grant.action,JSON.stringify(b),grant.issuedAtMs,grant.expiresAtMs]);
      const proofA=Symbol('grant-A'),proofB=Symbol('grant-B');
      const registry=new Map([[proofA,firstGrant],[proofB,secondGrant]]);const seen=[];
      const authority={async resolve(proof){const grant=registry.get(proof);if(!grant)throw new ForbiddenException();return {binding:b,grant};},
        async requireCancellation(binding,grant,tx){
          assert.ok(Object.isFrozen(binding));assert.ok(Object.isFrozen(grant));seen.push(grant.grantId);
          const rows=await tx.$queryRaw`SELECT id FROM review_worker_grant WHERE id=${grant.grantId} AND issuer=${grant.grantIssuer}
            AND worker_issuer=${grant.workerIssuer} AND subject=${grant.workerSubject} AND audience=${grant.serviceAudience}
            AND version=${grant.grantVersion} AND action=${grant.action} AND resource=${JSON.stringify(binding)}::jsonb
            AND issued_ms=${grant.issuedAtMs}::bigint AND expires_ms=${grant.expiresAtMs}::bigint AND revoked=false
            AND issued_ms<=extract(epoch FROM clock_timestamp())*1000 AND expires_ms>extract(epoch FROM clock_timestamp())*1000`;
          if(rows.length!==1)throw new ForbiddenException();
        }};
      const service=fenceService(database,b,authority);
      await service.cancel(proofA); // Existing shared fence must not bypass grants.
      const holder=await pool.connect();let first,second;
      try{
        await holder.query('BEGIN');await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
        first=service.cancel(proofA).then(value=>({value}),error=>({error}));
        second=service.cancel(proofB).then(value=>({value}),error=>({error}));
        let waiters=[];const deadline=Date.now()+4000;
        while(Date.now()<deadline){waiters=(await pool.query("SELECT pid,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%AuthAdmissionControl%' AND pid<>$1",[holder.processID])).rows;if(waiters.length===2)break;await delay(20);}
        assert.equal(waiters.length,2);
        assert.ok(waiters.some(waiter=>waiter.blockers.includes(holder.processID)));
        for(const waiter of waiters){
          assert.ok(waiter.blockers.some(pid=>pid===holder.processID||waiters.some(other=>other.pid===pid)));
          await blocked({processID:waiter.pid},{processID:waiter.blockers[0]});
        }
        await pool.query('UPDATE review_worker_grant SET revoked=true WHERE id=$1',[firstGrant.grantId]);
        await holder.query('COMMIT');
        const [one,two]=await Promise.all([first,second]);assert.equal(one.error.getStatus(),403);assert.equal(two.error,undefined);
        assert.deepEqual(two.value,{...b,status:'AUTH_ADMISSION_CANCELLED'});
        await assert.rejects(()=>service.cancel(proofA),e=>e.getStatus()===403);
        await service.cancel(proofB);
        assert.ok(seen.includes(firstGrant.grantId)&&seen.includes(secondGrant.grantId));
        assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:b.namespaceId,attemptComponent:b.attemptComponent}}),1);
      }finally{await holder.query('ROLLBACK');holder.release();if(first)await first;if(second)await second;}
    });
    const {parseRecoveryConfig}=require('../dist/recovery-runtime/recovery-config.js');
    const {RecoveryRuntimeService}=require('../dist/recovery-runtime/recovery-runtime.service.js');
    const {RecoveryGrantStore,RecoveryRestoreAuthority}=require('../dist/recovery-runtime/recovery-store.js');
    const {AssertionReplayService}=require('../dist/service-auth/assertion-replay.service.js');
    const {RecoveryRuntimeController}=require('../dist/recovery-runtime/recovery-runtime.controller.js');
    const {configureHttp}=require('../dist/configure-http.js');
    const recoveryPath='/internal/v1/auth/login/admissions/cancel';
    const workerKeys=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048});
    const registration={issuer:'urn:test:runtime-worker',subject:'urn:test:runtime-worker',audience:'urn:test:runtime-auth',grantIssuer:'urn:test:runtime-grants',
      method:'POST',path:recoveryPath,action:'CANCEL_LOGIN',scope:'EXACT_ADMISSION',delegation:'INDEPENDENT_WORKER',keys:[{kid:'worker-test',pem:workerKeys.publicKey.export({format:'pem',type:'spki'}).toString()}]};
    const runtimeConfig=parseRecoveryConfig({restoreEpoch:randomUUID(),registrations:[registration],budgets:{bodyBytes:4096,overallMs:15000,maxWaitMs:500,transactionMs:3000,statementMs:1000,lockMs:500,maxInFlight:2,maxGrantAgeMs:60000,fenceGlobal:1000,fencePerCaller:100}});
    let protectedEpoch=runtimeConfig.restoreEpoch;
    const restore={assertCurrent(epoch){if(epoch!==protectedEpoch)throw new (require('@nestjs/common').ServiceUnavailableException)({code:'AUTH_UNAVAILABLE'});}};
    const store=new RecoveryGrantStore(database),runtime=new RecoveryRuntimeService(database,new AssertionReplayService(database),{value:runtimeConfig},store,restore);
    function serviceProof(change={}){
      const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url'),now=Math.floor(Date.now()/1000);
      const input=encode({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid:'worker-test'})+'.'+encode({iss:registration.issuer,sub:registration.subject,aud:registration.audience,jti:randomUUID().replaceAll('-',''),iat:now,exp:now+30,...change});
      return input+'.'+require('node:crypto').sign('sha256',Buffer.from(input),workerKeys.privateKey).toString('base64url');
    }
    async function runtimeGrant(change={}){
      const binding=await fenceBinding();
      const grant=await database.client.authRecoveryWorkerGrant.create({data:{id:randomUUID(),version:1,workerIssuer:registration.issuer,
        workerSubject:registration.subject,serviceAudience:registration.audience,grantIssuer:registration.grantIssuer,
        callerIssuer:binding.callerIssuer,contextBinding:binding.contextBinding,namespaceId:binding.namespaceId,admissionEpoch:binding.epoch,
        attemptComponent:binding.attemptComponent,restoreEpoch:runtimeConfig.restoreEpoch,issuedAt:new Date(Date.now()-100),expiresAt:new Date(Date.now()+60000),...change}});
      return {binding,grant,body:Buffer.from(JSON.stringify({grantId:grant.id,grantVersion:grant.version,reference:binding}))};
    }
    const dispatch=(r,token=serviceProof(),instance=runtime)=>instance.execute('POST',recoveryPath,['Authorization','Bearer '+token],r.body);
    await check('recovery runtime verifies real service proof, consumes durable replay and rechecks exact local grant scope',async()=>{
      const r=await runtimeGrant(),token=serviceProof();
      assert.equal((await dispatch(r,token)).status,'AUTH_ADMISSION_CANCELLED');
      await assert.rejects(()=>dispatch(r,token),e=>e.getStatus()===401);
      assert.equal((await dispatch(r)).status,'AUTH_ADMISSION_CANCELLED');
      for(const claims of [{iss:'urn:test:wrong'},{aud:'marketplace'},{sub:'other-worker'},{exp:Math.floor(Date.now()/1000)-10}])await assert.rejects(()=>dispatch(r,serviceProof(claims)),e=>e.getStatus()===401);
      const wrong={body:Buffer.from(JSON.stringify({grantId:r.grant.id,grantVersion:1,reference:{...r.binding,contextBinding:'other-context'}}))};
      await assert.rejects(()=>dispatch(wrong),e=>e.getStatus()===403);
      await assert.rejects(()=>runtime.execute('GET',recoveryPath,[],r.body),e=>e.getStatus()===404);
      const unavailable=new RecoveryRuntimeService(database,new AssertionReplayService(database),{value:runtimeConfig},store,new RecoveryRestoreAuthority());
      await assert.rejects(()=>dispatch(r,serviceProof(),unavailable),e=>e.getStatus()===503);
    });
    await check('recovery runtime rejects stale/expired/revoked grants and protected restore epoch changes',async()=>{
      for(const change of [{issuedAt:new Date(Date.now()-120000)},{expiresAt:new Date(Date.now()-1),issuedAt:new Date(Date.now()-10000)},{revokedAt:new Date()},{workerSubject:'unregistered-worker'}]){
        const r=await runtimeGrant(change);await assert.rejects(()=>dispatch(r),e=>e.getStatus()===403);
      }
      const r=await runtimeGrant();protectedEpoch=randomUUID();
      await assert.rejects(()=>dispatch(r),e=>e.getStatus()===503);
      protectedEpoch=runtimeConfig.restoreEpoch;
    });
    await check('runtime grant revocation serializes with cancellation in both commit orders, including after the check',async()=>{
      for(const mode of ['cancel-first','revoke-first']){
        const r=await runtimeGrant();let ready,release;
        const entered=new Promise(resolve=>{ready=resolve;}),gate=new Promise(resolve=>{release=resolve;});
        const held={client:{$transaction:(run,options)=>database.client.$transaction(async tx=>{
          let control=false;
          const proxy=new Proxy(tx,{get(target,key){if(key==='$queryRaw')return async(strings,...values)=>{if(strings.join('').includes('FROM "AuthAdmissionControl"'))control=true;return target.$queryRaw(strings,...values);};return Reflect.get(target,key);}});
          const value=await run(proxy);
          if(control){const pid=(await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;ready(pid);await gate;}
          return value;
        },options)}};
        const heldStore=new RecoveryGrantStore(held),heldRuntime=new RecoveryRuntimeService(held,new AssertionReplayService(database),{value:runtimeConfig},heldStore,restore);
        const revoke=(s)=>s.revoke(r.grant.id,1,runtimeConfig,()=>Promise.resolve());
        const first=(mode==='cancel-first'?dispatch(r,serviceProof(),heldRuntime):revoke(heldStore)).then(value=>({value}),error=>{ready(null);return {error};});
        const pid=await entered;assert.ok(pid);
        const second=(mode==='cancel-first'?revoke(store):dispatch(r)).then(value=>({value}),error=>({error}));
        try{let waiter;const until=Date.now()+400;while(Date.now()<until){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[pid])).rows[0];if(waiter)break;await delay(10);}
          assert.ok(waiter);await blocked({processID:waiter.pid},{processID:pid});
        }finally{release();}
        const [one,two]=await Promise.all([first,second]);assert.equal(one.error,undefined);
        if(mode==='cancel-first'){assert.equal(two.error,undefined);assert.equal(one.value.status,'AUTH_ADMISSION_CANCELLED');}
        else assert.equal(two.error.getStatus(),403);
        await assert.rejects(()=>dispatch(r),e=>e.getStatus()===403);
      }
    });
    await check('runtime cancellation has bounded lock waits and uncertain commits preserve reconfirmable identity',async()=>{
      const r=await runtimeGrant(),holder=await pool.connect();
      try{
        await holder.query('BEGIN');await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
        const start=Date.now();await assert.rejects(()=>dispatch(r));assert.ok(Date.now()-start<5000);
        assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:r.binding.namespaceId,attemptComponent:r.binding.attemptComponent}}),0);
      }finally{await holder.query('ROLLBACK');holder.release();}
      const uncertain={client:{$transaction:async(run,options)=>{
        let mutation=false;const value=await database.client.$transaction(async tx=>{
          const proxy=new Proxy(tx,{get(target,key){if(key==='$queryRaw')return async(strings,...values)=>{if(strings.join('').includes('FROM "AuthAdmissionControl"'))mutation=true;return target.$queryRaw(strings,...values);};return Reflect.get(target,key);}});
          return run(proxy);
        },options);if(mutation)throw new Error('synthetic lost acknowledgement');return value;
      }}};
      const uRuntime=new RecoveryRuntimeService(uncertain,new AssertionReplayService(database),{value:runtimeConfig},new RecoveryGrantStore(uncertain),restore);
      await assert.rejects(()=>dispatch(r,serviceProof(),uRuntime));assert.equal((await dispatch(r)).status,'AUTH_ADMISSION_CANCELLED');
    });
    await check('actual recovery HTTP transport validates exact wire and safely projects results/errors',async()=>{
      const {NestFactory}=require('@nestjs/core');
      class RuntimeTestModule{}
      const app=await NestFactory.create({module:RuntimeTestModule,controllers:[RecoveryRuntimeController],providers:[{provide:RecoveryRuntimeService,useValue:runtime}]},{rawBody:true,logger:false,abortOnError:false});
      configureHttp(app);await app.listen(0,'127.0.0.1');
      try{
        const r=await runtimeGrant(),base=await app.getUrl();
        const send=(body,token=serviceProof())=>fetch(base+recoveryPath,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body});
        let response=await send(r.body);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
        const result=await response.json();assert.equal(result.status,'AUTH_ADMISSION_CANCELLED');assert.equal('grantId' in result,false);
        response=await send('{"grantId":"duplicate","grantId":"secret-marker"}');assert.equal(response.status,400);assert.equal(JSON.stringify(await response.json()).includes('secret-marker'),false);
        response=await send(r.body,serviceProof({aud:'wrong'}));assert.equal(response.status,401);assert.deepEqual(await response.json(),{code:'SERVICE_AUTH_INVALID',outcome:'UNCONFIRMED'});
        response=await fetch(base+'/health/recovery');assert.equal(response.status,200);
      }finally{await app.close();}
    });
    await check('protected epoch changes during observed waits reject stale recovery workers',async()=>{
      const r=await runtimeGrant(),holder=await pool.connect();let pending;
      try{
        await holder.query('BEGIN');await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
        pending=dispatch(r).then(value=>({value}),error=>({error}));
        let waiter;const until=Date.now()+400;while(Date.now()<until){waiter=(await pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))",[holder.processID])).rows[0];if(waiter)break;await delay(10);}
        assert.ok(waiter);await blocked({processID:waiter.pid},holder);protectedEpoch=randomUUID();await holder.query('COMMIT');
        assert.equal((await pending).error.getStatus(),503);
        assert.equal(await database.client.authAdmissionCancellationFence.count({where:{namespaceId:r.binding.namespaceId,attemptComponent:r.binding.attemptComponent}}),0);
      }finally{await holder.query('ROLLBACK');holder.release();if(pending)await pending;protectedEpoch=runtimeConfig.restoreEpoch;}
    });
    await check('non-owner runtime locks grant IDs without revocation privilege; separate admin role alone revokes',async()=>{
      const suffix=randomUUID().replaceAll('-',''),runtimeRole='review_runtime_'+suffix,adminRole='review_admin_'+suffix;
      const roleUrls=new Map(),rolePools=new Map(),roleDatabases=new Map();
      // Generated LOGIN roles/passwords exist only in this disposable cluster.
      for(const role of [runtimeRole,adminRole]){
        const password=randomBytes(32).toString('hex'),roleUrl=new URL(process.env.DATABASE_URL);
        roleUrl.username=role;roleUrl.password=password;roleUrls.set(role,roleUrl.toString());
        await pool.query('CREATE ROLE "'+role+'" LOGIN PASSWORD \''+password+'\' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT');
        await pool.query('GRANT USAGE ON SCHEMA public TO "'+role+'"');
        await pool.query('GRANT SELECT ON "AuthRecoveryWorkerGrant","AuthAdmissionControl","AuthAdmissionNamespace" TO "'+role+'"');
        await pool.query('GRANT UPDATE ("activeHour","closedThroughHour","updatedAt") ON "AuthAdmissionControl" TO "'+role+'"');
        await pool.query('GRANT UPDATE ("closedAt") ON "AuthAdmissionNamespace" TO "'+role+'"');
      }
      await pool.query('GRANT UPDATE ("revokedAt") ON "AuthRecoveryWorkerGrant" TO "'+adminRole+'"');
      const r=await runtimeGrant();
      const roleTransaction=async(role,run)=>{
        let p=rolePools.get(role);if(!p){p=new Pool({connectionString:roleUrls.get(role),max:2});rolePools.set(role,p);}
        const c=await p.connect();
        try{await c.query('BEGIN');const identity=(await c.query('SELECT current_user AS current,session_user AS session')).rows[0];
          assert.deepEqual(identity,{current:role,session:role});await run(c);await c.query('COMMIT');
        }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
      };
      const roleDatabase=role=>{
        let db=roleDatabases.get(role);if(db)return db;
        const previous=process.env.DATABASE_URL;
        try{process.env.DATABASE_URL=roleUrls.get(role);db=new (require('../dist/database.service.js').DatabaseService)();roleDatabases.set(role,db);}
        finally{process.env.DATABASE_URL=previous;}
        return db;
      };
      try{
      await roleTransaction(runtimeRole,async c=>{
        assert.equal((await c.query('SELECT current_user AS name')).rows[0].name,runtimeRole);
        await rejected(c,'42501',()=>c.query('SELECT id FROM "AuthRecoveryWorkerGrant" WHERE id=$1 FOR UPDATE',[r.grant.id]));
      });
      await pool.query('GRANT UPDATE (id) ON "AuthRecoveryWorkerGrant" TO "'+runtimeRole+'"');
      const evidence={workerIssuer:r.grant.workerIssuer,workerSubject:r.grant.workerSubject,serviceAudience:r.grant.serviceAudience,
        grantIssuer:r.grant.grantIssuer,grantId:r.grant.id,grantVersion:r.grant.version,action:'CANCEL_LOGIN',issuedAtMs:r.grant.issuedAt.getTime(),expiresAtMs:r.grant.expiresAt.getTime()};
      const runtimeDb=roleDatabase(runtimeRole),runtimeStore=new RecoveryGrantStore(runtimeDb);
      assert.deepEqual((await runtimeDb.client.$queryRaw`SELECT current_user AS current,session_user AS session`)[0],{current:runtimeRole,session:runtimeRole});
      assert.equal((await runtimeStore.read(r.grant.id,runtimeConfig)).id,r.grant.id);
      await runtimeDb.client.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`;
        await runtimeStore.requireCurrent(r.binding,evidence,runtimeConfig,tx);
      });
      await roleTransaction(runtimeRole,async c=>{
        const identity=(await c.query(`SELECT r.rolsuper,r.rolcreaterole,r.rolcreatedb,
          (SELECT relowner=r.oid FROM pg_class WHERE oid='"AuthRecoveryWorkerGrant"'::regclass) AS owns_grants
          FROM pg_roles r WHERE rolname=current_user`)).rows[0];
        assert.deepEqual(identity,{rolsuper:false,rolcreaterole:false,rolcreatedb:false,owns_grants:false});
        await rejected(c,'42501',()=>c.query('UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1',[r.grant.id]));
        await rejected(c,'42501',()=>c.query('UPDATE "AuthRecoveryWorkerGrant" SET version=version+1 WHERE id=$1',[r.grant.id]));
        await rejected(c,'42501',()=>c.query('INSERT INTO "AuthRecoveryWorkerGrant" SELECT * FROM "AuthRecoveryWorkerGrant" WHERE id=$1',[r.grant.id]));
        await rejected(c,'23514',()=>c.query('UPDATE "AuthRecoveryWorkerGrant" SET id=$2 WHERE id=$1',[r.grant.id,randomUUID()]));
        await rejected(c,'42501',()=>c.query('DELETE FROM "AuthRecoveryWorkerGrant" WHERE id=$1',[r.grant.id]));
        await rejected(c,'42501',()=>c.query('TRUNCATE "AuthRecoveryWorkerGrant"'));
        await rejected(c,'42501',()=>c.query('ALTER TABLE "AuthRecoveryWorkerGrant" DISABLE TRIGGER ALL'));
      });
      await new RecoveryGrantStore(roleDatabase(adminRole)).revoke(r.grant.id,1,runtimeConfig,()=>Promise.resolve());
      await runtimeDb.client.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`;
        await assert.rejects(()=>runtimeStore.requireCurrent(r.binding,evidence,runtimeConfig,tx),e=>e.getStatus()===403);
      });
      await roleTransaction(adminRole,async c=>{
        assert.equal((await c.query('SELECT current_user AS name')).rows[0].name,adminRole);
        await rejected(c,'23514',()=>c.query('UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=NULL WHERE id=$1',[r.grant.id]));
        await rejected(c,'42501',()=>c.query('UPDATE "AuthRecoveryWorkerGrant" SET version=version+1 WHERE id=$1',[r.grant.id]));
      });
      }finally{
        await Promise.allSettled([...roleDatabases.values()].map(db=>db.onModuleDestroy()));
        await Promise.allSettled([...rolePools.values()].map(p=>p.end()));
      }
    });
    // JNP-CANCEL-01 parameters are confined to the disposable E6 composition.
    const jnpConfig=parseRecoveryConfig({...runtimeConfig,budgets:{...runtimeConfig.budgets,
      overallMs:6500,maxWaitMs:250,transactionMs:1500,statementMs:750,lockMs:250,
      maxInFlight:1,maxGrantAgeMs:30000}});
    await require('./recovery-restricted-role-checks.cjs')({pool,database,url,check,rejected,fixture,fenceBinding,
      config:jnpConfig,serviceProof,path:recoveryPath});
    await check('recovery readiness accepts origin/always triggers and rejects replica-only, disabled and replica-session modes',async()=>{
      const original=(await pool.query(`SELECT tgenabled FROM pg_trigger WHERE tgrelid='"AuthAdmissionReservation"'::regclass AND tgname='auth_admission_reservation_fenced'`)).rows[0].tgenabled;
      const commands={O:'ENABLE',A:'ENABLE ALWAYS',R:'ENABLE REPLICA',D:'DISABLE'};
      try{
        assert.equal((await pool.query('SHOW session_replication_role')).rows[0].session_replication_role,'origin');
        for(const mode of ['R','D','O','A']){
          await pool.query('ALTER TABLE "AuthAdmissionReservation" '+commands[mode]+' TRIGGER auth_admission_reservation_fenced');
          assert.equal((await pool.query(`SELECT tgenabled FROM pg_trigger WHERE tgrelid='"AuthAdmissionReservation"'::regclass AND tgname='auth_admission_reservation_fenced'`)).rows[0].tgenabled,mode);
          if(mode==='R'||mode==='D')await assert.rejects(()=>runtime.readiness(),e=>e.getStatus()===503);
          else assert.deepEqual(await runtime.readiness(),{status:'READY',integration:'ADMISSION_CANCELLATION'});
        }
        const replicaDb={client:{$transaction:(run,options)=>database.client.$transaction(async tx=>{
          await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'");return run(tx);
        },options)}};
        const replicaRuntime=new RecoveryRuntimeService(replicaDb,new AssertionReplayService(database),{value:runtimeConfig},store,restore);
        await assert.rejects(()=>replicaRuntime.readiness(),e=>e.getStatus()===503);
      }finally{
        await pool.query('ALTER TABLE "AuthAdmissionReservation" '+commands[original]+' TRIGGER auth_admission_reservation_fenced');
      }
    });
    console.log(`PASS: ${groups} isolated review groups. Synthetic rotation/authority only; live flows remain gated.`);
  } finally {
    try { if (database) await database.onModuleDestroy(); }
    finally {
      try { if (pool) await pool.end(); }
      finally { if (started) await command('docker', ['stop', container]); }
    }
  }
}
main().catch(error => {
  // Never print raw database/tool errors, URLs, keys or credentials.
  console.error('FAIL: ' + stage + '; details withheld; code=' +
    (/^[A-Z0-9_]{3,32}$/.test(error.code ?? '') ? error.code : 'REVIEW_CHECK_FAILED'));
  process.exitCode = 1;
});
