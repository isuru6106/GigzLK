// Owned PostgreSQL + real Learning read/bridge code. ALL admission, custody,
// session and independent-control providers below are synthetic TEST FIXTURES.
// No production authority, restore approval, BFF wire or startup is installed.
'use strict';
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { fork } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const helper = require('../../../../infrastructure/postgres/learning-drill-support.cjs');
const SOURCE = 'gigzlk_learning_drill_source', TARGET = 'gigzlk_learning_drill_restore';
const RUNTIME = 'gigzlk_learning_read_runtime';
const course = '11111111-1111-4111-8111-111111111111';
const learner = '22222222-2222-4222-8222-222222222222';
const unavailable = error => error?.getStatus?.() === 503 && error.getResponse().code === 'AUTH_UNAVAILABLE';

async function fixtureChild(input) {
  require('reflect-metadata');
  const { Pool } = require('pg');
  const { createLearningDelegationBridge } = require('../../dist/delegation-bridge');
  const { createLearningReadAuthority } = require('../../dist/auth-read-authority');
  const { createLearningReadHost, requireLearningReadRole } = require('../../dist/read-host');
  const { LearnerProgress } = require('../../dist/progress');
  // Only this disposable child uses a frozen fixture clock. It prevents host
  // startup/load contention from expiring the 30-second ticket for unrelated reasons.
  const originalNow = Date.now;
  Date.now = () => input.now + 1000;
  const runtime = new Pool(input.runtime), owner = new Pool(input.owner);
  let queries = 0, consumed = 0, independentChecks = 0, release;
  runtime.on('connect', client => {
    const query = client.query.bind(client);
    client.query = (...args) => { queries++; return query(...args); };
  });
  let required = { ...input.independent };
  const message = update => {
    if (update.type === 'revoke-and-release') { required.revoked = true; release?.(); }
  };
  process.on('message', message);
  try {
    await requireLearningReadRole(runtime);
    queries = 0; // Admission denials must not start any Learning transaction/read.
    const row = (await owner.query('SELECT association,custody,local_control FROM fixture_authority.invocation WHERE id=$1', [input.id])).rows[0];
    assert.ok(row);
    let control = { ...row.local_control, revision: required.minimumRevision };
    if (input.mode === 'missing') control = null;
    if (input.mode === 'lower-revision') control = row.local_control;
    if (input.mode === 'old') control = { ...control, issuedAt: input.now - 30001 };
    if (input.mode === 'mismatched-epoch') control = { ...control, restoreEpoch: randomUUID() };
    if (input.mode === 'mismatched-authority') control = { ...control, authorityId: 'foreign-fixture' };
    if (input.mode === 'revoked') required.revoked = true;
    const association = row.association, ticket = association.ticket;
    const registration = { ...ticket.registration, preflightMs: 2000 };
    const env = { NODE_ENV: 'test', LEARNING_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION' };
    // Test verifier only. Native Auth cryptography/session behavior is covered
    // separately by auth-native.cjs; no fabricated token is production evidence.
    const ports = {
      verifyServiceAssertion(_token, expected) {
        assert.deepEqual(expected, { issuer: registration.issuer, subject: registration.subject, audience: registration.audience });
        return { issuer: registration.issuer, jti: ticket.invocationId,
          issuedAt: Math.floor(input.now / 1000), expiresAt: Math.floor(input.now / 1000) + 30 };
      },
      async consumeInvocation(_invocation, target, signal) {
        signal.throwIfAborted(); assert.equal(target.path, ticket.path);
        const rows = await owner.query('UPDATE fixture_authority.invocation SET consumed=true WHERE id=$1 AND consumed=false RETURNING association', [input.id]);
        if (rows.rowCount !== 1) throw Error('Fixture admission already consumed');
        consumed++; return rows.rows[0].association;
      },
      async readCustody() {
        if (input.mode === 'withheld-custody') {
          const held = new Promise(resolve => { release = resolve; });
          process.send({ type: 'custody-held' }); await held;
        }
        return row.custody;
      },
      readLocalControl() { return control; },
      assertIndependentCurrent(c) {
        independentChecks++;
        // This requirement is supplied independently by the parent fixture,
        // NOT learned from the restored rows or the bridge's in-memory high-water.
        if (required.revoked || c.authorityId !== required.authorityId || c.restoreEpoch !== required.epoch || c.revision < required.minimumRevision)
          throw Error('Independent fixture denied');
      },
      requireCurrent(a, action) {
        assert.equal(a.ticket.learnerId, learner);
        assert.ok(a.ticket.actions.includes(action));
        if (required.revoked) throw Error('Fixture grant revoked');
      },
    };
    try {
      const bridge = createLearningDelegationBridge(env, registration,
        { authorityId: required.authorityId, maxControlAgeMs: 30000, maxInFlight: 1, maxRetained: 4 }, ports);
      const authority = createLearningReadAuthority(env, registration, bridge, {
        async check() { return { status: 'ACTIVE', audience: 'marketplace', accountId: learner,
          sessionId: ticket.sessionId, sessionExpiresAt: ticket.sessionExpiresAt }; },
      });
      const host = createLearningReadHost(env, runtime, authority);
      const proof = await host.http.authenticate({ method: 'GET', url: ticket.path, rawHeaders: ['Authorization', 'Bearer fixture.fixture.fixture'] });
      const progress = await new LearnerProgress(runtime, host.learner, host.readLocks).read(proof, course);
      return { status: 200, courseId: progress.courseId, queries, consumed, independentChecks };
    } catch (error) {
      assert.ok(unavailable(error), 'Expected only fixed AUTH_UNAVAILABLE');
      return { status: 503, code: 'AUTH_UNAVAILABLE', queries, consumed, independentChecks };
    }
  } finally {
    process.removeListener('message', message);
    Date.now = originalNow;
    await runtime.end(); await owner.end();
  }
}

function child(input) {
  return new Promise((resolve, reject) => {
    const processChild = fork(__filename, ['--fixture-child'], {
      env: helper.childEnv(), stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    let result, held = false, failure;
    const timer = setTimeout(() => { failure = Error('Owned fixture child deadline exceeded'); processChild.kill(); }, 15000);
    processChild.on('message', value => {
      if (value.type === 'custody-held') {
        held = true;
        processChild.send({ type: 'revoke-and-release' });
      } else result = value;
    });
    processChild.on('error', () => { failure = Error('Owned fixture child failed'); });
    processChild.on('exit', code => {
      clearTimeout(timer);
      if (failure || code !== 0 || !result || result.fatal) reject(failure ?? Error('Fixture child failed (sanitized)'));
      else resolve({ ...result, held });
    });
    processChild.send(input);
  });
}

if (process.argv.includes('--fixture-child')) {
  process.once('message', input => {
    fixtureChild(input).then(result => { process.send(result); process.disconnect(); },
      () => { process.send({ fatal: true }); process.exitCode = 1; process.disconnect(); });
  });
} else {
  test('disposable restore/restart cannot restore Learning authority', { timeout: 120000 }, async t => {
    const db = await helper.instance(helper.parse(['--engine', 'native',
      ...(process.env.LEARNING_DRILL_PG_BIN ? ['--pg-bin', process.env.LEARNING_DRILL_PG_BIN] : [])]));
    const now = Date.now(), epoch = randomUUID();
    const independent = { authorityId: 'external-test-fixture', epoch, minimumRevision: 1, revoked: false };
    const scenarios = ['valid', 'missing', 'lower-revision', 'old', 'revoked', 'mismatched-epoch', 'mismatched-authority', 'withheld-custody', 'consumed-replay'];
    const ids = Object.fromEntries(scenarios.map(mode => [mode, randomUUID()]));
    const run = (database, mode) => child({ id: ids[mode], mode, now, independent,
      runtime: db.nativeConnection(database), owner: db.nativeConnection(database, 'postgres') });
    try {
      db.sql(SOURCE, `REVOKE CREATE,TEMP ON DATABASE ${SOURCE} FROM PUBLIC;
        CREATE ROLE ${RUNTIME} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${db.runtimePassword}';`);
      for (const name of helper.MIGRATIONS) db.sql(SOURCE, readFileSync(path.join(__dirname, '../../migrations', name), 'utf8'));
      db.sql(SOURCE, `INSERT INTO learning_course(id,revision,state,title,lessons) VALUES('${course}',1,'DRAFT','Synthetic restore fixture','[]');
        INSERT INTO learning_course_version(course_id,revision,title,lessons) VALUES('${course}',1,'Synthetic restore fixture','[]');
        UPDATE learning_course SET published_revision=1,state='PUBLISHED';
        INSERT INTO learning_enrolment(course_id,learner_id,published_revision) VALUES('${course}','${learner}',1);
        CREATE SCHEMA fixture_authority; REVOKE ALL ON SCHEMA fixture_authority FROM PUBLIC;
        CREATE TABLE fixture_authority.invocation(id uuid PRIMARY KEY,association jsonb NOT NULL,custody jsonb NOT NULL,local_control jsonb NOT NULL,consumed boolean NOT NULL DEFAULT false);`);
      for (const mode of scenarios) {
        const registration = { id: 'fixture-learning', version: 1, issuer: 'urn:test:bff', subject: 'urn:test:bff',
          audience: 'urn:test:learning', authAudience: 'urn:test:auth', callerScope: 'fixture-learning-read', restoreEpoch: epoch };
        const binding = { callerIssuer: registration.issuer, serviceAudience: registration.authAudience, application: 'MARKETPLACE',
          contextBinding: randomUUID(), operationId: randomUUID(), bffEpoch: randomUUID(), selectionGeneration: 1, operationFence: 1,
          admission: { namespaceId: randomUUID(), epoch: randomUUID(), attemptComponent: randomUUID(), attemptId: randomUUID() } };
        const ticket = { invocationId: randomBytes(16).toString('hex'), registration, binding, authenticatedContextId: randomUUID(),
          authenticatedEpoch: randomUUID(), method: 'GET', path: '/api/v1/learning/courses/' + course + '/progress',
          courseId: course, actions: ['READ_PROGRESS', 'DISCLOSE'], learnerId: learner, sessionId: randomUUID(),
          accessExpiresAt: now + 60000, sessionExpiresAt: now + 60000, issuedAt: now, expiresAt: now + 20000 };
        const association = { ticket, delegationId: 'fixture-delegation', delegationVersion: 1 };
        const custody = { binding, authenticatedContextId: ticket.authenticatedContextId, authenticatedEpoch: ticket.authenticatedEpoch,
          learnerId: learner, sessionId: ticket.sessionId, state: 'ENABLED', accessToken: 'fixture-only-not-a-credential',
          accessExpiresAt: ticket.accessExpiresAt, sessionExpiresAt: ticket.sessionExpiresAt };
        const control = { authorityId: independent.authorityId, restoreEpoch: epoch, revision: 1, issuedAt: now, expiresAt: now + 20000, state: 'CURRENT' };
        db.sql(SOURCE, `INSERT INTO fixture_authority.invocation(id,association,custody,local_control) VALUES('${ids[mode]}',
          '${JSON.stringify(association)}','${JSON.stringify(custody)}','${JSON.stringify(control)}');`);
      }
      await t.test('restricted original reads succeed; consumed admission is retained in backup', async () => {
        assert.equal((await run(SOURCE, 'consumed-replay')).status, 200);
      });
      const before = helper.verify(db, SOURCE), dump = db.backup();
      independent.minimumRevision = 2; // External fixture advances AFTER backup.
      db.createTarget(); db.sql(TARGET, `REVOKE CREATE,TEMP ON DATABASE ${TARGET} FROM PUBLIC;`);
      db.restore(dump);
      assert.deepEqual(helper.verify(db, TARGET), before);
      db.restartNative(); // Subsequent reads also run in a fresh Node process.
      await t.test('restored/restarted data, lock bridge and effective privileges match source', () => {
        assert.throws(() => db.nativeConnection('production'), /OWNED_NATIVE_CONNECTION_REQUIRED/);
        assert.throws(() => db.nativeConnection(TARGET, 'unapproved-role'), /OWNED_NATIVE_CONNECTION_REQUIRED/);
        assert.deepEqual(helper.verify(db, TARGET), before);
        assert.equal(db.sql(TARGET, `SELECT has_schema_privilege('${RUNTIME}','fixture_authority','USAGE');`), 'f');
        assert.equal(db.sql(TARGET, "SELECT count(*) FROM fixture_authority.invocation WHERE local_control->>'revision'='1';"), String(scenarios.length));
      });
      for (const mode of scenarios.filter(mode => mode !== 'valid')) await t.test(mode + ' denies after restore and fresh bridge process', async () => {
        const result = await run(TARGET, mode);
        assert.equal(result.status, 503); assert.equal(result.code, 'AUTH_UNAVAILABLE'); assert.equal(result.queries, 0);
        if (mode === 'withheld-custody') { assert.equal(result.held, true); assert.equal(result.consumed, 1); }
        if (mode === 'lower-revision') assert.ok(result.independentChecks > 0, 'Independent minimum must reject a fresh bridge');
        if (!['withheld-custody', 'consumed-replay'].includes(mode)) assert.equal(result.consumed, 0);
      });
      await t.test('separately current fixture authority permits a read without changing Learning rows/grants', async () => {
        const result = await run(TARGET, 'valid'); assert.equal(result.status, 200); assert.equal(result.courseId, course);
        assert.ok(result.queries > 0); assert.deepEqual(helper.verify(db, TARGET), before);
      });
    } finally { await db.cleanup(); }
  });
}
