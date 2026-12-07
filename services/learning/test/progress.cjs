// Synthetic learners, author and lesson acknowledgements only.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');
const { LearningCatalog } = require('../dist/catalog');
const { LearnerProgress } = require('../dist/progress');
const { LearningModule } = require('../dist/learning.module');

test('version-bound self-reported progress with real PostgreSQL', async t => {
  const url = new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_learning_test');
  const schema = 'learning_progress_' + randomUUID().replaceAll('-', '');
  const bootstrap = new Pool({ connectionString: url.toString() });
  await bootstrap.query('CREATE SCHEMA ' + schema);
  await bootstrap.end();
  const pool = new Pool({ connectionString: url.toString(), options: '-c search_path=' + schema });
  try {
    for (const migration of ['001_catalog.sql', '002_progress.sql','003_assessments.sql','004_badges_media.sql']) {
      await pool.query(readFileSync(join(__dirname, '../migrations', migration), 'utf8'));
    }
    const catalog = new LearningCatalog(pool, { async callerScope() { return 'synthetic-author'; }, async require() {} });
    const courseId = randomUUID(), lessonId = randomUUID(), learnerId = randomUUID();
    await catalog.mutate(null, randomUUID(), { action: 'CREATE', courseId, title: 'Synthetic course' });
    await catalog.mutate(null, randomUUID(), { action: 'EDIT', courseId, expectedRevision: 1,
      title: 'Synthetic course', lessons: [{ id: lessonId, title: 'Synthetic lesson', body: 'Synthetic content' }] });
    let denied = null;
    const authority = {
      async resolve() { return { callerScope: 'synthetic-learner-service', learnerId }; },
      async require(_proof, action) { if (denied === action) { const { ForbiddenException } = require('@nestjs/common'); throw new ForbiddenException(); } },
    };
    const progress = new LearnerProgress(pool, authority);
    const enrol = { action: 'ENROL', courseId, publishedRevision: 3 };
    let initial;
    const enrolOperation = randomUUID();
    await t.test('default Nest wiring denies; drafts cannot be enrolled', async () => {
      const provider = LearningModule.withPool(pool).providers.find(p => p.provide === LearnerProgress);
      await assert.rejects(() => provider.useFactory().mutate(null, randomUUID(), enrol), e => e.getStatus() === 503);
      await assert.rejects(() => progress.mutate(null, randomUUID(), enrol), e => e.getStatus() === 409);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_enrolment')).rows[0].n, 0);
      await catalog.mutate(null, randomUUID(), { action: 'PUBLISH', courseId, expectedRevision: 2 });
    });
    await t.test('enrolment binds exact publication and concurrent duplicates create one record', async () => {
      await assert.rejects(() => progress.mutate(null, randomUUID(), { ...enrol, publishedRevision: 2 }), e => e.getStatus() === 409);
      const results = await Promise.all([progress.mutate(null, enrolOperation, enrol), progress.mutate(null, enrolOperation, enrol)]);
      assert.deepEqual(results[0], results[1]);
      initial = results[0];
      assert.equal(initial.status, 'IN_PROGRESS');
      assert.equal(initial.publishedRevision, 3);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_enrolment')).rows[0].n, 1);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_progress_audit')).rows[0].n, 1);
    });
    await t.test('foreign lesson and injected learner/completion fields fail without progress', async () => {
      await assert.rejects(() => progress.mutate(null, randomUUID(), { action: 'ACKNOWLEDGE', courseId, expectedRevision: 1, lessonId: randomUUID() }), e => e.getStatus() === 400);
      await assert.rejects(() => progress.mutate(null, randomUUID(), { ...enrol, learnerId: randomUUID(), complete: true }), e => e.getStatus() === 400);
      assert.equal((await pool.query('SELECT revision FROM learning_enrolment')).rows[0].revision, 1);
    });
    await t.test('disclosure denial rolls back acknowledgement and audit', async () => {
      denied = 'DISCLOSE';
      await assert.rejects(() => progress.mutate(null, randomUUID(), { action: 'ACKNOWLEDGE', courseId, expectedRevision: 1, lessonId }), e => e.getStatus() === 403);
      denied = null;
      assert.equal((await pool.query('SELECT revision FROM learning_enrolment')).rows[0].revision, 1);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_progress_audit')).rows[0].n, 1);
    });
    await t.test('concurrent acknowledgements cannot double advance progress', async () => {
      const request = { action: 'ACKNOWLEDGE', courseId, expectedRevision: 1, lessonId };
      const results = await Promise.allSettled([progress.mutate(null, randomUUID(), request), progress.mutate(null, randomUUID(), request)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(results.find(r => r.status === 'rejected').reason.getStatus(), 409);
      const result = results.find(r => r.status === 'fulfilled').value;
      assert.equal(result.status, 'SELF_REPORTED_COMPLETE');
      assert.equal(result.evidence, 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT');
      assert.deepEqual(result.acknowledgedLessons, [lessonId]);
      const repeated = await progress.mutate(null, randomUUID(), { ...request, expectedRevision: 2 });
      assert.equal(repeated.revision, 2);
    });
    await t.test('replay requires disclosure and original identity binding', async () => {
      denied = 'ENROL';
      assert.deepEqual(await progress.mutate(null, enrolOperation, enrol), initial);
      denied = 'DISCLOSE';
      await assert.rejects(() => progress.mutate(null, enrolOperation, enrol), e => e.getStatus() === 403);
      denied = null;
      const other = new LearnerProgress(pool, { ...authority, async resolve() { return { callerScope: 'synthetic-learner-service', learnerId: randomUUID() }; } });
      await assert.rejects(() => other.mutate(null, enrolOperation, enrol), e => e.getStatus() === 409);
    });
    await t.test('lost commit acknowledgement recovers the same progress operation', async () => {
      const operationId = randomUUID();
      const request = { action: 'ACKNOWLEDGE', courseId, expectedRevision: 2, lessonId };
      const uncertain = { async connect() {
        const client = await pool.connect();
        return { release: () => client.release(), async query(sql, values) {
          const result = await client.query(sql, values);
          if (sql === 'COMMIT') throw new Error('Synthetic lost commit acknowledgement');
          return result;
        } };
      } };
      await assert.rejects(() => new LearnerProgress(uncertain, authority).mutate(null, operationId, request), e => e.getStatus() === 503);
      const result = await progress.mutate(null, operationId, request);
      assert.equal(result.revision, 2);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_progress_audit WHERE operation_id=$1', [operationId])).rows[0].n, 1);
    });
    await t.test('archival stops new acknowledgements but preserves original retry outcome', async () => {
      await catalog.mutate(null, randomUUID(), { action: 'ARCHIVE', courseId, expectedRevision: 3 });
      await assert.rejects(() => progress.mutate(null, randomUUID(), { action: 'ACKNOWLEDGE', courseId, expectedRevision: 2, lessonId }), e => e.getStatus() === 409);
      assert.deepEqual(await progress.mutate(null, enrolOperation, enrol), initial);
    });
    await t.test('current read recovers latest progress while original retries retain historical results', async () => {
      const before = (await pool.query('SELECT (SELECT count(*) FROM learning_progress_operation)::int operations,(SELECT count(*) FROM learning_progress_audit)::int audits')).rows[0];
      const current = await progress.read({learnerId:randomUUID()}, courseId);
      assert.equal(current.learnerId,learnerId);assert.equal(current.revision,2);
      assert.equal(current.publishedRevision,3);assert.equal(current.lessonCount,1);
      assert.equal(current.status,'SELF_REPORTED_COMPLETE');assert.equal(current.evidence,'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT');
      assert.deepEqual(current.acknowledgedLessons,[lessonId]);
      assert.deepEqual(await progress.mutate(null,enrolOperation,enrol),initial);
      assert.equal(initial.revision,1);assert.equal(initial.status,'IN_PROGRESS');
      assert.deepEqual(Object.keys(current).sort(),['acknowledgedLessons','courseId','evidence','learnerId','lessonCount','publishedRevision','revision','status']);
      assert.deepEqual((await pool.query('SELECT (SELECT count(*) FROM learning_progress_operation)::int operations,(SELECT count(*) FROM learning_progress_audit)::int audits')).rows[0],before);
    });
    await t.test('current read is learner scoped and missing enrolments never create records', async () => {
      const other = new LearnerProgress(pool,{...authority,async resolve(){return {callerScope:'synthetic',learnerId:randomUUID()};}});
      await assert.rejects(()=>other.read(null,courseId),e=>e.getStatus()===404);
      await assert.rejects(()=>progress.read(null,randomUUID()),e=>e.getStatus()===404);
      assert.equal((await pool.query('SELECT count(*)::int n FROM learning_enrolment')).rows[0].n,1);
    });
    await t.test('read defaults deny, validates identifiers and hides storage errors', async () => {
      const provider=LearningModule.withPool(pool).providers.find(p=>p.provide===LearnerProgress);
      await assert.rejects(()=>provider.useFactory().read(null,courseId),e=>e.getStatus()===503);
      await assert.rejects(()=>provider.useFactory().read(null,'bad'),e=>e.getStatus()===400);
      const unavailable=new LearnerProgress({async connect(){throw Error('private storage detail');}},authority);
      await assert.rejects(()=>unavailable.read(null,courseId),e=>e.getStatus()===503&&!JSON.stringify(e.getResponse()).includes('private'));
    });
    await t.test('current read independently requires read and disclosure authority, including absent resources', async () => {
      for(const action of ['READ_PROGRESS','DISCLOSE']){
        denied=action;await assert.rejects(()=>progress.read(null,courseId),e=>e.getStatus()===403);
        await assert.rejects(()=>progress.read(null,randomUUID()),e=>e.getStatus()===403);
      }
      denied=null;
      let disclosures=0;
      const lateDenial=new LearnerProgress(pool,{resolve:authority.resolve,async require(_proof,action){if(action==='DISCLOSE'&&++disclosures===3){const{ForbiddenException}=require('@nestjs/common');throw new ForbiddenException();}}});
      await assert.rejects(()=>lateDenial.read(null,courseId),e=>e.getStatus()===403);assert.equal(disclosures,3);
      assert.equal((await progress.read(null,courseId)).revision,2);
    });
    await t.test('read waits for the enrolment writer and returns its committed revision', async () => {
      const writer=await pool.connect();let pending;
      try{
        await writer.query('BEGIN');
        await writer.query('SELECT course_id FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE',[courseId,learnerId]);
        // Synthetic local writer: no new completion claim, only a revision advance.
        await writer.query('UPDATE learning_enrolment SET revision=revision+1 WHERE course_id=$1 AND learner_id=$2',[courseId,learnerId]);
        pending=progress.read(null,courseId);
        let waiting=false;
        for(let i=0;i<100&&!waiting;i++){
          waiting=(await pool.query("SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE 'SELECT published_revision,revision,acknowledged_lessons FROM learning_enrolment%FOR SHARE' AND query_start>transaction_timestamp()-interval '1 minute'")).rowCount>0;
          if(!waiting)await new Promise(r=>setTimeout(r,5));
        }
        assert.equal(waiting,true);await writer.query('COMMIT');
        const result=await pending;assert.equal(result.revision,3);assert.equal(result.publishedRevision,3);
      }finally{await writer.query('ROLLBACK');writer.release();if(pending)await pending.catch(()=>{});}
    });
    await t.test('denial after an enrolment lock wait prevents disclosure', async () => {
      const writer=await pool.connect();let pending;
      try{
        await writer.query('BEGIN');await writer.query('SELECT course_id FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE',[courseId,learnerId]);
        pending=progress.read(null,courseId);
        let waiting=false;
        for(let i=0;i<100&&!waiting;i++){
          waiting=(await pool.query("SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE 'SELECT published_revision,revision,acknowledged_lessons FROM learning_enrolment%FOR SHARE' AND query_start>transaction_timestamp()-interval '1 minute'")).rowCount>0;
          if(!waiting)await new Promise(r=>setTimeout(r,5));
        }
        assert.equal(waiting,true);denied='READ_PROGRESS';
        const rejected=assert.rejects(()=>pending,e=>e.getStatus()===403);
        await writer.query('ROLLBACK');await rejected;
      }finally{await writer.query('ROLLBACK');writer.release();if(pending)await pending.catch(()=>{});denied=null;}
    });
  } finally { await pool.end(); }
});
