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
test('read-only host HTTP, visibility, scoped lock waits and SELECT-only runtime', async t => {
  const url = new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname)); assert.equal(url.pathname, '/gigzlk_learning_test');
  const schema = 'read_host_' + randomUUID().replaceAll('-', ''), role = 'gigzlk_learning_read_runtime';
  const admin = new Pool({ connectionString: url.href });
  await admin.query('CREATE SCHEMA ' + schema);
  const pool = new Pool({ connectionString: url.href, options: '-c search_path=' + schema, application_name: schema, max: 5 });
  const a = randomUUID(), b = randomUUID(), course = randomUUID(), draft = randomUUID(), archived = randomUUID(), lesson = randomUUID();
  const policy = fixture(a, b); let main, limited, restricted;
  const password = randomBytes(24).toString('hex');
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
    await admin.query('CREATE ROLE ' + role + " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '" + password + "'");
    const runtime = new URL(url.href); runtime.username = role; runtime.password = password;
    restricted = new Pool({ connectionString: runtime.href, options: '-c search_path=' + schema, application_name: schema + '_runtime' });
    await t.test('unprovisioned bridge denies audit and HTTP progress without owner fallback', async () => {
      await assert.rejects(()=>requireLearningReadRole(restricted));
      await pool.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
      await pool.query('GRANT SELECT ON learning_course,learning_course_version,learning_enrolment TO '+role);
      const unprovisioned=await server(restricted,policy.ports);
      try {
        const result=await fetch(unprovisioned.url+path(course)+'/progress',{headers:{authorization:'Bearer synthetic-a'}});
        assert.equal(result.status,503);assert.deepEqual(await result.json(),{code:'DOMAIN_UNAVAILABLE'});
      } finally {await unprovisioned.app.close();}
    });
    await t.test('mutation privilege drift aborts the whole provisioning transaction', async () => {
      await pool.query('GRANT UPDATE(title) ON learning_course TO '+role);
      const migration=await pool.connect();
      try {
        await assert.rejects(()=>migration.query(readFileSync(join(__dirname,'../migrations/005_read_locks.sql'),'utf8')),e=>e.message==='Learning runtime mutation/ownership/DDL privilege drift');
        await migration.query('ROLLBACK');
        assert.equal((await migration.query("SELECT count(*) FROM pg_roles WHERE rolname='gigzlk_learning_lock_owner'")).rows[0].count,'0');
        assert.equal((await migration.query("SELECT count(*) FROM pg_proc WHERE pronamespace=current_schema()::regnamespace AND proname LIKE 'learning_lock_%'")).rows[0].count,'0');
      } finally {await migration.query('ROLLBACK');migration.release();await pool.query('REVOKE UPDATE(title) ON learning_course FROM '+role);}
    });
    await t.test('unapproved named-role default EXECUTE aborts provisioning with no partial artifacts', async () => {
      const outsider='learning_default_'+randomUUID().replaceAll('-','');
      await admin.query('CREATE ROLE '+outsider+' NOLOGIN');
      await pool.query('GRANT USAGE ON SCHEMA '+schema+' TO '+outsider);
      await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA '+schema+' GRANT EXECUTE ON FUNCTIONS TO '+outsider);
      const aclSnapshot=async client=>({
        schema:(await client.query('SELECT nspacl::text FROM pg_namespace WHERE nspname=$1',[schema])).rows,
        tables:(await client.query('SELECT c.relname,c.relacl::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 ORDER BY c.relname',[schema])).rows,
      });
      const migration=await pool.connect(), beforeAcl=await aclSnapshot(migration);
      try {
        const grant=(await migration.query("SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a WHERE d.defaclnamespace=$1::regnamespace AND a.grantee=$2::regrole AND a.privilege_type='EXECUTE'",[schema,outsider])).rows;
        assert.equal(grant.length,1,'Actual named-role function default grant installed');
        await assert.rejects(()=>migration.query(readFileSync(join(__dirname,'../migrations/005_read_locks.sql'),'utf8')),e=>e.message==='Learning lock function ACL drift');
        await migration.query('ROLLBACK');
        assert.equal((await migration.query("SELECT count(*) FROM pg_roles WHERE rolname='gigzlk_learning_lock_owner'")).rows[0].count,'0');
        assert.equal((await migration.query("SELECT count(*) FROM pg_proc WHERE pronamespace=current_schema()::regnamespace AND proname LIKE 'learning_lock_%'")).rows[0].count,'0');
        assert.deepEqual(await aclSnapshot(migration),beforeAcl,'No partial schema/table grants committed');
      } finally {
        await migration.query('ROLLBACK');migration.release();
        await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA '+schema+' REVOKE EXECUTE ON FUNCTIONS FROM '+outsider);
        await admin.query('DROP OWNED BY '+outsider);await admin.query('DROP ROLE '+outsider);
      }
    });
    await pool.query(readFileSync(join(__dirname, '../migrations/005_read_locks.sql'), 'utf8'));
    await requireLearningReadRole(restricted);
    main = await server(restricted, policy.ports);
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
          const waiting = await pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1||'_runtime' AND wait_event_type='Lock' AND query LIKE '%learning_lock_enrolment%'", [schema]);
          if (waiting.rowCount) break;
          assert.ok(Date.now() < end, 'Observe actual enrolment lock wait'); await new Promise(r => setTimeout(r, 10));
        }
        policy.denied.add(a + ':READ_PROGRESS'); await blocker.query('ROLLBACK');
        assert.equal((await pending).status, 403); assert.deepEqual(await snapshot(), before);
        await blocker.query('BEGIN'); await blocker.query('SELECT course_id FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE NOWAIT',[course,a]); await blocker.query('ROLLBACK');
      } finally { policy.denied.clear(); await blocker.query('ROLLBACK'); blocker.release(); if (pending) await pending.catch(() => {}); }
    });
    await t.test('disclosure revoked during final projection IO withholds the successful domain result', async () => {
      const original = restricted.query.bind(restricted), entered = Promise.withResolvers(), resume = Promise.withResolvers();
      let armed = true, pending;
      restricted.query = async (...args) => {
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
      } finally { resume.resolve(); policy.denied.clear(); restricted.query = original; if (pending) await pending.catch(() => {}); }
    });
    await t.test('non-login owner has only exact locking column privileges, no DDL or role delegation', async () => {
      const owner=(await pool.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolinherit FROM pg_roles WHERE rolname='gigzlk_learning_lock_owner'")).rows[0];
      assert.ok(Object.values(owner).every(value=>value===false));
      assert.equal((await pool.query("SELECT count(*) FROM pg_auth_members WHERE member='gigzlk_learning_lock_owner'::regrole OR roleid='gigzlk_learning_lock_owner'::regrole")).rows[0].count,'0');
      assert.equal((await pool.query("SELECT has_schema_privilege('gigzlk_learning_lock_owner',$1,'CREATE') AS allowed",[schema])).rows[0].allowed,false);
      const grants=(await pool.query("SELECT table_name,column_name,privilege_type FROM information_schema.column_privileges WHERE grantee='gigzlk_learning_lock_owner' AND table_schema=$1 ORDER BY table_name,column_name,privilege_type",[schema])).rows;
      assert.deepEqual(grants,[
        {table_name:'learning_course',column_name:'id',privilege_type:'SELECT'},
        {table_name:'learning_course',column_name:'id',privilege_type:'UPDATE'},
        {table_name:'learning_enrolment',column_name:'course_id',privilege_type:'SELECT'},
        {table_name:'learning_enrolment',column_name:'course_id',privilege_type:'UPDATE'},
        {table_name:'learning_enrolment',column_name:'learner_id',privilege_type:'SELECT'},
      ]);
    });
    await t.test('lock functions expose no data, accept UUIDs only and hold only the requested rows', async () => {
      const client = await restricted.connect(), contender = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query('SELECT learning_lock_course($1::uuid),learning_lock_enrolment($1::uuid,$2::uuid)', [course,a]);
        assert.deepEqual(result.rows, [{learning_lock_course:'',learning_lock_enrolment:''}]);
        await contender.query('BEGIN');
        await assert.rejects(() => contender.query('SELECT id FROM learning_course WHERE id=$1 FOR UPDATE NOWAIT',[course]), e=>e.code==='55P03');
        await contender.query('ROLLBACK'); await contender.query('BEGIN');
        await assert.rejects(() => contender.query('SELECT course_id FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE NOWAIT',[course,a]), e=>e.code==='55P03');
        await contender.query('ROLLBACK'); await contender.query('BEGIN');
        await contender.query('SELECT course_id FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE NOWAIT',[course,b]);
        await contender.query('SELECT id FROM learning_course WHERE id=$1 FOR UPDATE NOWAIT',[draft]);
        await contender.query('ROLLBACK'); await client.query('ROLLBACK');
        await assert.rejects(()=>client.query('SELECT learning_lock_course($1::uuid)', ["1; UPDATE learning_course SET title='bad'"]),e=>e.code==='22P02');
        await assert.rejects(()=>client.query('SELECT id FROM learning_course WHERE id=$1 FOR UPDATE',[course]),e=>e.code==='42501');
      } finally { await client.query('ROLLBACK'); await contender.query('ROLLBACK'); client.release(); contender.release(); }
      assert.deepEqual(await snapshot(),before);
    });
    await t.test('missing grants, PUBLIC execution and modified function bodies fail startup audit', async () => {
      await pool.query('REVOKE EXECUTE ON FUNCTION learning_lock_course(uuid) FROM '+role);
      await assert.rejects(()=>requireLearningReadRole(restricted));
      await pool.query('GRANT EXECUTE ON FUNCTION learning_lock_course(uuid) TO '+role);
      await pool.query('GRANT EXECUTE ON FUNCTION learning_lock_course(uuid) TO PUBLIC');
      await assert.rejects(()=>requireLearningReadRole(restricted));
      await pool.query('REVOKE EXECUTE ON FUNCTION learning_lock_course(uuid) FROM PUBLIC');
      await pool.query("CREATE OR REPLACE FUNCTION learning_lock_course(p_course uuid) RETURNS void LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path TO pg_catalog AS 'BEGIN RETURN; END'");
      await assert.rejects(()=>requireLearningReadRole(restricted));
      await pool.query('CREATE OR REPLACE FUNCTION learning_lock_course(p_course uuid) RETURNS void LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path TO pg_catalog AS '+"'BEGIN PERFORM id FROM "+schema+".learning_course WHERE id=p_course FOR SHARE; END'");
      await requireLearningReadRole(restricted);
      const stranger='learning_stranger_'+randomUUID().replaceAll('-','');
      await admin.query('CREATE ROLE '+stranger+' NOLOGIN');
      await pool.query('GRANT USAGE ON SCHEMA '+schema+' TO '+stranger);
      const tx=await pool.connect();
      try { await tx.query('SET ROLE '+stranger); await assert.rejects(()=>tx.query('SELECT learning_lock_course($1::uuid)',[course]),e=>e.code==='42501'); }
      finally {await tx.query('RESET ROLE');tx.release();await admin.query('DROP OWNED BY '+stranger);await admin.query('DROP ROLE '+stranger);}
    });
    await t.test('scoped lock bridge passes role audit without runtime mutation grants', async () => {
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
      for (const sql of ['UPDATE learning_course SET title=title', 'DELETE FROM learning_enrolment', 'INSERT INTO learning_course(id) VALUES(gen_random_uuid())', 'CREATE TABLE forbidden(id int)', 'ALTER TABLE learning_course ADD COLUMN forbidden int', 'DROP TABLE learning_enrolment'])
        await assert.rejects(() => restricted.query(sql), e => e.code === '42501');
      limited = await server(restricted, fixture(a, b).ports);
      const result = await fetch(limited.url + path(course) + '/progress', { headers: { authorization: 'Bearer synthetic-a' } });
      assert.equal(result.status, 200); assert.equal((await result.json()).courseId, course);
      assert.deepEqual(await snapshot(), before);
    });
  } finally {
    await limited?.app.close(); await main?.app.close(); await restricted?.end();
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.query('DROP OWNED BY gigzlk_learning_lock_owner,' + role);
    await admin.query('DROP ROLE gigzlk_learning_lock_owner,' + role);
    await pool.end(); await admin.end();
  }
});
