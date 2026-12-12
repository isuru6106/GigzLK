// Synthetic question content and allowing authority are test fixtures only.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { LearningCatalog } = require('../dist/catalog');
const { LearnerProgress } = require('../dist/progress');
const { LearningAssessments, grade, validateDefinition } = require('../dist/assessments');
const { LearningModule } = require('../dist/learning.module');

function definition(courseId) {
  const questions = Array.from({ length: 2 }, () => {
    const options = [{ id: randomUUID(), text: 'Synthetic correct' }, { id: randomUUID(), text: 'Synthetic incorrect' }];
    return { id: randomUUID(), prompt: 'Synthetic question', options, correctOptionId: options[0].id };
  });
  return { id: randomUUID(), version: 1, courseId, courseRevision: 3, passPercent: 50,
    maxAttempts: 1, requireCourseAcknowledgements: true, prerequisitePasses: [], questions };
}
test('single-choice grading boundaries and invalid answer ownership', () => {
  const d = validateDefinition(definition(randomUUID()));
  const answers = d.questions.map(q => ({ questionId: q.id, optionId: q.correctOptionId }));
  assert.equal(grade(d, answers).passed, true);
  answers[0].optionId = d.questions[0].options[1].id;
  assert.deepEqual(grade(d, answers), { correct: 1, total: 2, passed: true });
  assert.equal(grade({ ...d, passPercent: 51 }, answers).passed, false);
  assert.throws(() => grade(d, answers.slice(1)));
  assert.throws(() => grade(d, [answers[0], answers[0]]));
  assert.throws(() => grade(d, [{ ...answers[0], optionId: d.questions[1].options[0].id }, answers[1]]));
  assert.throws(() => validateDefinition({ ...d, questions: [d.questions[0], d.questions[0]] }));
  assert.throws(() => validateDefinition({ ...d, score: 100 }));
});

test('immutable assessment versions and persistent learner attempts', async t => {
  const url = new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_learning_test');
  const schema = 'learning_assess_' + randomUUID().replaceAll('-', '');
  const bootstrap = new Pool({ connectionString: url.toString() });
  await bootstrap.query('CREATE SCHEMA ' + schema); await bootstrap.end();
  const pool = new Pool({ connectionString: url.toString(), options: '-c search_path=' + schema });
  try {
    for (const file of ['001_catalog.sql','002_progress.sql','003_assessments.sql','004_badges_media.sql']) await pool.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
    const author = { async callerScope() { return 'synthetic-author'; }, async require() {} };
    const learnerId = randomUUID();
    let denied = null;
    const learner = { async resolve() { return { callerScope: 'synthetic-learner', learnerId }; },
      async require(_proof, action) { if (denied === action) { const { ForbiddenException } = require('@nestjs/common'); throw new ForbiddenException(); } } };
    const catalog = new LearningCatalog(pool, author), progress = new LearnerProgress(pool, learner);
    const assessments = new LearningAssessments(pool, author, learner);
    const courseId = randomUUID(), lessonId = randomUUID();
    await catalog.mutate(null, randomUUID(), { action: 'CREATE', courseId, title: 'Synthetic course' });
    await catalog.mutate(null, randomUUID(), { action: 'EDIT', courseId, expectedRevision: 1, title: 'Synthetic course', lessons: [{ id: lessonId, title: 'Synthetic', body: 'Synthetic content' }] });
    await catalog.mutate(null, randomUUID(), { action: 'PUBLISH', courseId, expectedRevision: 2 });
    await progress.mutate(null, randomUUID(), { action: 'ENROL', courseId, publishedRevision: 3 });
    const d = definition(courseId);
    await t.test('default runtime denies publication and attempts', async () => {
      const provider = LearningModule.withPool(pool).providers.find(p => p.provide === LearningAssessments);
      await assert.rejects(() => provider.useFactory().publish(null, randomUUID(), d), e => e.getStatus() === 503);
      await assert.rejects(() => provider.useFactory().start(null, randomUUID(), d.id, 1), e => e.getStatus() === 503);
    });
    const publishOp = randomUUID();
    await t.test('published versions and operation bindings cannot be changed', async () => {
      await assessments.publish(null, publishOp, d);
      await assessments.publish(null, publishOp, d);
      await assert.rejects(() => assessments.publish(null, publishOp, { ...d, passPercent: 99 }), e => e.getStatus() === 409);
      await assert.rejects(() => assessments.publish(null, randomUUID(), d), e => e.getStatus() === 409);
      await assert.rejects(() => pool.query("UPDATE learning_assessment_version SET definition='{}' WHERE id=$1", [d.id]));
    });
    await t.test('self-reported course prerequisite denies before acknowledgements', async () => {
      await assert.rejects(() => assessments.start(null, randomUUID(), d.id, 1), e => e.getStatus() === 409);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_attempt')).rows[0].n, 0);
      await progress.mutate(null, randomUUID(), { action: 'ACKNOWLEDGE', courseId, expectedRevision: 1, lessonId });
    });
    await t.test('start permission revoked during enrolment lock wait rolls back without consuming quota', async () => {
      const lockedDefinition = definition(courseId);
      await assessments.publish(null, randomUUID(), lockedDefinition);
      const operationId = randomUUID();
      let startAllowed = true, startChecks = 0, writerPid;
      const checkedBindings = [];
      const currentLearner = {
        resolve: learner.resolve,
        async require(_proof, action, currentCourse, currentLearnerId) {
          assert.equal(currentCourse, courseId);
          assert.equal(currentLearnerId, learnerId);
          if (action === 'START_ASSESSMENT') {
            startChecks++;
            checkedBindings.push([currentCourse, currentLearnerId]);
            if (!startAllowed) {
              const { ForbiddenException } = require('@nestjs/common');
              throw new ForbiddenException('Synthetic start permission revoked');
            }
          }
          // DISCLOSE deliberately remains permitted after start revocation.
        },
      };
      const observedPool = { async connect() {
        const client = await pool.connect();
        writerPid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        return client;
      } };
      const blocker = await pool.connect();
      let pending;
      try {
        await blocker.query('BEGIN');
        await blocker.query('SET LOCAL statement_timeout = 10000');
        await blocker.query('SELECT course_id FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE', [courseId, learnerId]);
        pending = new LearningAssessments(observedPool, author, currentLearner)
          .start(null, operationId, lockedDefinition.id, 1);
        // Attach the rejection handler before releasing the held lock.
        const deniedStart = assert.rejects(pending, error => error.getStatus() === 403);
        const deadline = Date.now() + 5000;
        for (;;) {
          if (writerPid) {
            const state = (await pool.query("SELECT wait_event_type,query,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE pid=$1", [writerPid])).rows[0];
            if (state?.wait_event_type === 'Lock' && state.query.includes('learning_enrolment') && state.blockers.length > 0) break;
          }
          assert.ok(Date.now() < deadline, 'start must actually wait on the enrolment row lock');
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(startChecks, 1, 'start was initially authorized before the wait');
        startAllowed = false;
        await currentLearner.require(null, 'DISCLOSE', courseId, learnerId);
        await blocker.query('COMMIT');
        await deniedStart;
        assert.equal(startChecks, 2, 'exact start action must be checked again after the wait');
        assert.deepEqual(checkedBindings, [[courseId, learnerId], [courseId, learnerId]]);
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_attempt WHERE assessment_id=$1', [lockedDefinition.id])).rows[0].n, 0);
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_operation WHERE operation_id=$1', [operationId])).rows[0].n, 0);
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_audit WHERE operation_id=$1', [operationId])).rows[0].n, 0);
        // The original operation can use the still-unconsumed single attempt once
        // independently authorized again; no replacement identity is needed.
        startAllowed = true;
        const retry = await new LearningAssessments(pool, author, currentLearner)
          .start(null, operationId, lockedDefinition.id, 1);
        assert.ok(retry.attemptId);
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_attempt WHERE assessment_id=$1', [lockedDefinition.id])).rows[0].n, 1);
      } finally {
        startAllowed = false;
        await blocker.query('ROLLBACK').catch(() => {});
        if (pending) await pending.catch(() => {});
        blocker.release();
      }
    });
    let started, startOp;
    await t.test('concurrent starts respect version attempt limit and hide answer keys', async () => {
      const op1 = randomUUID(), op2 = randomUUID();
      const results = await Promise.allSettled([assessments.start(null, op1, d.id, 1), assessments.start(null, op2, d.id, 1)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(results.find(r => r.status === 'rejected').reason.getStatus(), 409);
      const index = results.findIndex(r => r.status === 'fulfilled');
      started = results[index].value; startOp = index === 0 ? op1 : op2;
      assert.ok(!JSON.stringify(started).includes('correctOptionId'));
      assert.deepEqual(await assessments.start(null, startOp, d.id, 1), started);
      denied = 'DISCLOSE';
      await assert.rejects(() => assessments.start(null, startOp, d.id, 1), e => e.getStatus() === 403);
      denied = null;
    });
    const answers = d.questions.map(q => ({ questionId: q.id, optionId: q.correctOptionId }));
    await t.test('invalid and denied submissions do not consume the started attempt', async () => {
      await assert.rejects(() => assessments.submit(null, randomUUID(), started.attemptId, []), e => e.getStatus() === 400);
      denied = 'DISCLOSE';
      await assert.rejects(() => assessments.submit(null, randomUUID(), started.attemptId, answers), e => e.getStatus() === 403);
      denied = null;
      assert.equal((await pool.query('SELECT state FROM learning_assessment_attempt WHERE id=$1',[started.attemptId])).rows[0].state, 'STARTED');
      const other = new LearningAssessments(pool, author, { ...learner, async resolve() { return { callerScope: 'synthetic-learner', learnerId: randomUUID() }; } });
      await assert.rejects(() => other.submit(null, randomUUID(), started.attemptId, answers), e => e.getStatus() === 409);
    });
    await t.test('grading uses the attempt version after a newer definition is published', async () => {
      const newer = { ...d, version: 2, passPercent: 100, questions: d.questions.map(q => ({ ...q, correctOptionId: q.options[1].id })) };
      await assessments.publish(null, randomUUID(), newer);
      const op = randomUUID();
      const results = await Promise.all([assessments.submit(null, op, started.attemptId, answers), assessments.submit(null, op, started.attemptId, [...answers].reverse())]);
      assert.deepEqual(results[0], results[1]);
      assert.equal(results[0].passed, true); assert.equal(results[0].version, 1);
      await assert.rejects(() => assessments.submit(null, randomUUID(), started.attemptId, answers), e => e.getStatus() === 409);
      await assert.rejects(() => pool.query("UPDATE learning_assessment_attempt SET result='{}' WHERE id=$1",[started.attemptId]));
    });
    await t.test('exact prior pass is required for a dependent assessment', async () => {
      const dependent = { ...definition(courseId), prerequisitePasses: [{ assessmentId: d.id, version: 2 }] };
      await assessments.publish(null, randomUUID(), dependent);
      await assert.rejects(() => assessments.start(null, randomUUID(), dependent.id, 1), e => e.getStatus() === 409);
      const allowed = { ...dependent, id: randomUUID(), prerequisitePasses: [{ assessmentId: d.id, version: 1 }] };
      await assessments.publish(null, randomUUID(), allowed);
      assert.ok((await assessments.start(null, randomUUID(), allowed.id, 1)).attemptId);
    });
    await t.test('start rollback preserves quota and lost acknowledgement recovers original attempt', async () => {
      const retryDefinition = definition(courseId);
      await assessments.publish(null, randomUUID(), retryDefinition);
      denied = 'DISCLOSE';
      await assert.rejects(() => assessments.start(null, randomUUID(), retryDefinition.id, 1), e => e.getStatus() === 403);
      denied = null;
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_attempt WHERE assessment_id=$1',[retryDefinition.id])).rows[0].n, 0);
      const uncertain = { async connect() {
        const client = await pool.connect();
        return { release: () => client.release(), async query(sql, values) {
          const result = await client.query(sql, values);
          if (sql === 'COMMIT') throw new Error('Synthetic lost acknowledgement');
          return result;
        } };
      } };
      const operationId = randomUUID();
      await assert.rejects(() => new LearningAssessments(uncertain, author, learner).start(null, operationId, retryDefinition.id, 1), e => e.getStatus() === 503);
      assert.ok((await assessments.start(null, operationId, retryDefinition.id, 1)).attemptId);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM learning_assessment_attempt WHERE assessment_id=$1',[retryDefinition.id])).rows[0].n, 1);
    });
  } finally { await pool.end(); }
});
