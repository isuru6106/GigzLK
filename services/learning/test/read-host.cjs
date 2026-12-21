// Explicit synthetic admission/local-policy ports and owner-seeded data only.
// Real PostgreSQL, HTTP and restricted LOGIN evidence; not live Auth acceptance.
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { ForbiddenException } = require('@nestjs/common');
const { createLearningReadHost, requireLearningReadRole } = require('../dist/read-host');
const { LearningModule } = require('../dist/learning.module');
const { DomainErrors } = require('../dist/http-boundary');
const settings = { NODE_ENV: 'test', LEARNING_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION' };
function fixture(a, b) {
  const admissions = new WeakMap(); let unavailable = false, asynchronous = false;
  const denied = new Set(), seen = [];
  const ports = {
    assertCurrent() { if (unavailable) throw Error('Private authority detail'); },
    async authenticate(req) {
      const actor = req.headers?.authorization === 'Bearer synthetic-a' ? a : req.headers?.authorization === 'Bearer synthetic-b' ? b : null;
      if (!actor) throw new ForbiddenException();
      const proof = Object.freeze({}); admissions.set(proof, actor); return proof;
    },
    async resolve(proof) { return { callerScope: 'synthetic-service', learnerId: admissions.get(proof) }; },
    requireRead(proof, action, scope) {
      assert.equal(scope.learnerId, admissions.get(proof)); seen.push(action);
      if (asynchronous) return Promise.resolve();
      if (denied.has(scope.learnerId + ':' + action)) throw new ForbiddenException();
    },
  };
  return { ports, denied, seen, unavailable(v) { unavailable = v; }, asynchronous(v) { asynchronous = v; } };
}
async function server(pool, ports) {
  const composition = createLearningReadHost(settings, pool, ports);
  const app = await NestFactory.create(LearningModule.withPool(pool, composition), { logger: false });
  app.useGlobalFilters(new DomainErrors()); await app.listen(0, '127.0.0.1');
  return { app, url: await app.getUrl(), composition };
}
test('read host rejects absent bindings/profiles/production and never supplies default storage', async () => {
  const f = fixture(randomUUID(), randomUUID());
  for (const env of [{}, { ...settings, NODE_ENV: 'production' }]) assert.throws(() => createLearningReadHost(env, {}, f.ports));
  assert.throws(() => createLearningReadHost(settings, {}, {}));
  const host = createLearningReadHost(settings, {}, f.ports);
  await assert.rejects(() => host.storage.get('private', 'version'));
  await assert.rejects(() => host.storage.put('private', Buffer.alloc(1), 'image/png'));
});
test('read-only host HTTP, visibility, lock waits and SELECT-only provisioning blocker', async t => {
  const url = new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname)); assert.equal(url.pathname, '/gigzlk_learning_test');
  const schema = 'read_host_' + randomUUID().replaceAll('-', ''), role = 'read_only_' + randomUUID().replaceAll('-', '');
  const admin = new Pool({ connectionString: url.href });
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new Pool({ connectionString: url.href, options: '-c search_path=' + schema, application_name: schema, max: 5 });
  const a = randomUUID(), b = randomUUID(), course = randomUUID(), draft = randomUUID(), archived = randomUUID(), lesson = randomUUID();
  const policy = fixture(a, b); let main, limited, restricted;
  const path = id => '/api/v1/learning/courses/' + id;
  try {
    for (const file of ['001_catalog.sql', '002_progress.sql', '003_assessments.sql', '004_badges_media.sql'])
      await pool.query(readFileSync(join(__dirname, '../migrations', file), 'utf8'));
    const lessons = JSON.stringify([{ id: lesson, title: 'Synthetic lesson', body: 'PRIVATE_LESSON_BODY', videoUrl: 'https://example.test/private' }]);
    await pool.query("INSERT INTO learning_course(id,revision,state,title,lessons) VALUES($1,3,'PUBLISHED','Synthetic published',$4),($2,1,'DRAFT','Private draft',$4),($3,4,'ARCHIVED','Private archive',$4)", [course, draft, archived, lessons]);
    for (const id of [course, archived]) {
      await pool.query('INSERT INTO learning_course_version(course_id,revision,title,lessons) VALUES($1,3,$2,$3)', [id, 'Synthetic version', lessons]);
      await pool.query('UPDATE learning_course SET published_revision=3 WHERE id=$1', [id]);
    }
    await pool.query('INSERT INTO learning_enrolment(course_id,learner_id,published_revision,revision,acknowledged_lessons) VALUES($1,$2,3,1,$4),($1,$3,3,2,$5)', [course, a, b, [], [lesson]]);
    main = await server(pool, policy.ports);
    const get = (suffix = '', actor = 'a', id = course) => fetch(main.url + path(id) + suffix, { headers: { authorization: 'Bearer synthetic-' + actor } });
    const snapshot = async () => (await pool.query('SELECT * FROM learning_enrolment ORDER BY learner_id')).rows;
    const before = await snapshot();
    await t.test('published summary strips lesson bodies, videos, asset metadata and learner identity', async () => {
      const result = await get(); assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store');
      const body = await result.json(); assert.deepEqual(body.lessons, [{ id: lesson }]);
      assert.deepEqual(Object.keys(body).sort(), ['id', 'revision', 'state', 'title', 'publishedRevision', 'lessons'].sort());
      assert.ok(!JSON.stringify(body).includes('PRIVATE_LESSON_BODY'));
    });
    await t.test('progress always uses admitted learner and omits its identifier from the response', async () => {
      for (const [actor, count] of [['a', 0], ['b', 1]]) {
        const result = await get('/progress', actor); assert.equal(result.status, 200);
        const body = await result.json(); assert.equal(body.acknowledgedLessons.length, count);
        assert.equal(Object.hasOwn(body, 'learnerId'), false); assert.equal(body.evidence, 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT');
      }
      assert.equal((await get('/progress?learnerId=' + b)).status, 403);
    });
    await t.test('drafts, archives, foreign sessions, missing dependencies and async local authority deny', async () => {
      for (const id of [draft, archived]) for (const suffix of ['', '/progress']) assert.equal((await get(suffix, 'a', id)).status, 403);
      assert.equal((await get('', 'foreign')).status, 403);
      policy.unavailable(true); const denied = await get(); assert.equal(denied.status, 503);
      assert.ok(!JSON.stringify(await denied.json()).includes('Private authority detail')); policy.unavailable(false);
      policy.asynchronous(true); assert.equal((await get()).status, 503); policy.asynchronous(false);
    });
    await t.test('every mutation, badge, list and lesson path denies; state/history remain unchanged', async () => {
      for (const route of ['/api/v1/learning/courses/commands', '/api/v1/learning/enrolments/commands', '/api/v1/learning/assessments', '/api/v1/learning/badges'])
        assert.equal((await fetch(main.url + route, { method: 'POST', headers: { authorization: 'Bearer synthetic-a', 'content-type': 'application/json' }, body: '{}' })).status, 403);
      for (const route of ['/api/v1/learning/badges/' + randomUUID(), path(course) + '/lessons', '/api/v1/learning/courses']) {
        const result = await fetch(main.url + route, { headers: { authorization: 'Bearer synthetic-a' } });
        assert.ok([403, 404].includes(result.status));
      }
      assert.deepEqual(await snapshot(), before);
      for (const table of ['learning_catalog_operation', 'learning_catalog_audit', 'learning_progress_operation', 'learning_progress_audit', 'learning_assessment_attempt', 'learning_badge'])
        assert.equal((await pool.query('SELECT count(*) FROM ' + table)).rows[0].count, '0');
    });
    await t.test('READ_PROGRESS revoked during observed enrolment FOR SHARE wait denies despite allowed DISCLOSE', async () => {
      const blocker = await pool.connect(); let pending;
      try {
        await blocker.query('BEGIN'); await blocker.query('SELECT * FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE', [course, a]);
        pending = get('/progress'); const end = Date.now() + 3000;
        for (;;) {
          const waiting = await pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%FROM learning_enrolment%FOR SHARE%'", [schema]);
          if (waiting.rowCount) break;
          assert.ok(Date.now() < end, 'Observe actual enrolment lock wait'); await new Promise(r => setTimeout(r, 10));
        }
        policy.denied.add(a + ':READ_PROGRESS'); await blocker.query('ROLLBACK');
        assert.equal((await pending).status, 403); assert.deepEqual(await snapshot(), before);
      } finally { policy.denied.clear(); await blocker.query('ROLLBACK'); blocker.release(); if (pending) await pending.catch(() => {}); }
    });
    await t.test('disclosure revoked during final projection IO withholds the successful domain result', async () => {
      const original = pool.query.bind(pool), entered = Promise.withResolvers(), resume = Promise.withResolvers();
      let armed = true, pending;
      pool.query = async (...args) => {
        const result = await original(...args);
        if (armed && String(args[0]).startsWith('SELECT state,published_revision,revision')) {
          armed = false; entered.resolve(); await resume.promise;
        }
        return result;
      };
      try {
        pending = get(); await entered.promise;
        policy.denied.add(a + ':DISCLOSE'); resume.resolve();
        const denied = await pending; assert.equal(denied.status, 403);
        assert.ok(!JSON.stringify(await denied.json()).includes('Synthetic published'));
        assert.deepEqual(await snapshot(), before);
      } finally { resume.resolve(); policy.denied.clear(); pool.query = original; if (pending) await pending.catch(() => {}); }
    });
    await t.test('SELECT-only LOGIN audit passes, but unprovisioned progress lock fails closed with no UPDATE grant', async () => {
      const password = randomBytes(24).toString('hex');
      await admin.query('CREATE ROLE ' + role + " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" + password + "'");
      await pool.query('GRANT USAGE ON SCHEMA ' + schema + ' TO ' + role);
      await pool.query('GRANT SELECT ON learning_course,learning_course_version,learning_enrolment TO ' + role);
      const runtime = new URL(url.href); runtime.username = role; runtime.password = password;
      restricted = new Pool({ connectionString: runtime.href, options: '-c search_path=' + schema });
      await requireLearningReadRole(restricted); await assert.rejects(() => requireLearningReadRole(pool));
      await pool.query('GRANT SELECT ON learning_catalog_audit TO ' + role);
      await assert.rejects(() => requireLearningReadRole(restricted));
      await pool.query('REVOKE SELECT ON learning_catalog_audit FROM ' + role);
      await pool.query('GRANT SELECT ON learning_course TO ' + role + ' WITH GRANT OPTION');
      await assert.rejects(() => requireLearningReadRole(restricted));
      await pool.query('REVOKE GRANT OPTION FOR SELECT ON learning_course FROM ' + role);
      await requireLearningReadRole(restricted);
      const excessSchema = 'pgx_' + randomUUID().replaceAll('-', '');
      await admin.query('CREATE SCHEMA ' + excessSchema + ' AUTHORIZATION ' + role);
      await assert.rejects(() => requireLearningReadRole(restricted));
      await admin.query('DROP SCHEMA ' + excessSchema);
      const client = await restricted.connect();
      try { await client.query('BEGIN'); await assert.rejects(() => client.query('SELECT id FROM learning_course WHERE id=$1 FOR SHARE', [course]), e => e.code === '42501'); await client.query('ROLLBACK'); }
      finally { client.release(); }
      for (const sql of ['UPDATE learning_course SET title=title', 'DELETE FROM learning_enrolment', 'INSERT INTO learning_course(id) VALUES(gen_random_uuid())', 'CREATE TABLE forbidden(id int)'])
        await assert.rejects(() => restricted.query(sql), e => e.code === '42501');
      limited = await server(restricted, fixture(a, b).ports);
      const result = await fetch(limited.url + path(course) + '/progress', { headers: { authorization: 'Bearer synthetic-a' } });
      assert.equal(result.status, 503); assert.deepEqual(await result.json(), { code: 'DOMAIN_UNAVAILABLE' });
      assert.deepEqual(await snapshot(), before);
    });
  } finally {
    await limited?.app.close(); await main?.app.close(); await restricted?.end(); await pool.end(); await admin.end();
  }
});
