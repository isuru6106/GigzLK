// Synthetic catalog fixtures. Only an explicitly selected disposable database.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');
const { LearningCatalog } = require('../dist/catalog');
const { LearningModule } = require('../dist/learning.module');

test('invalid commands fail before authority or storage; unavailable storage stays generic', async () => {
  const authority = {
    async callerScope() { return 'synthetic-caller'; },
    async require() {},
  };
  const unavailable = new LearningCatalog({ async connect() { throw new Error('private connection detail'); } }, authority);
  await assert.rejects(() => unavailable.mutate(null, randomUUID(), { action: 'CREATE', courseId: randomUUID(), title: 'Synthetic' }),
    e => e.getStatus() === 503 && !JSON.stringify(e.getResponse()).includes('private'));
  const denied = new LearningCatalog({ async connect() { throw new Error('Storage must not be reached'); } }, {
    async callerScope() { throw new Error('Authority must not be reached'); },
  });
  await assert.rejects(() => denied.mutate(null, randomUUID(), { action: 'CREATE', courseId: randomUUID(), title: '' }), e => e.getStatus() === 400);
});

test('persistent Learning catalog with synthetic authority', async t => {
  const url = new URL(process.env.LEARNING_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_learning_test');
  const pool = new Pool({ connectionString: url.toString() });
  // A unique schema allows repeat runs without deleting existing data.
  const schema = 'learning_test_' + randomUUID().replaceAll('-', '');
  await pool.query('CREATE SCHEMA ' + schema);
  await pool.end();
  const isolated = new Pool({ connectionString: url.toString(), options: '-c search_path=' + schema });
  try {
    for (const file of ['001_catalog.sql','002_progress.sql','003_assessments.sql','004_badges_media.sql']) await isolated.query(readFileSync(join(__dirname, '../migrations', file), 'utf8'));
    let denied = null;
    const proof = Symbol('synthetic author');
    const authority = {
      async callerScope(value) { assert.equal(value, proof); return 'synthetic-author'; },
      async require(value, action) { assert.equal(value, proof); if (denied === action) { const { ForbiddenException } = require('@nestjs/common'); throw new ForbiddenException(); } },
    };
    const catalog = new LearningCatalog(isolated, authority);
    const id = randomUUID();
    const create = { action: 'CREATE', courseId: id, title: 'Synthetic introduction' };
    const operation = randomUUID();
    let draft;
    await t.test('normal Nest module wiring denies all business operations', async () => {
      const provider = LearningModule.withPool(isolated).providers[0];
      await assert.rejects(() => provider.useFactory().mutate(null, randomUUID(), create), e => e.getStatus() === 503);
      await assert.rejects(() => provider.useFactory().read(null, id), e => e.getStatus() === 403);
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_course')).rows[0].n, 0);
    });
    await t.test('concurrent identical requests recover one course and audit record', async () => {
      const results = await Promise.all([catalog.mutate(proof, operation, create), catalog.mutate(proof, operation, create)]);
      assert.deepEqual(results[0], results[1]);
      draft = results[0];
      assert.equal(draft.revision, 1);
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_catalog_audit')).rows[0].n, 1);
      await assert.rejects(() => catalog.mutate(proof, operation, { ...create, title: 'Changed' }), e => e.getStatus() === 409);
    });
    await t.test('replay has separate disclosure and creation permissions', async () => {
      denied = 'CREATE';
      assert.deepEqual(await catalog.mutate(proof, operation, create), draft);
      denied = 'DISCLOSE';
      await assert.rejects(() => catalog.mutate(proof, operation, create), e => e.getStatus() === 403);
      denied = null;
    });
    await t.test('publication requires content; invalid edits and client fields fail', async () => {
      await assert.rejects(() => catalog.mutate(proof, randomUUID(), { action: 'PUBLISH', courseId: id, expectedRevision: 1 }), e => e.getStatus() === 409);
      const lesson = { id: randomUUID(), title: 'Synthetic lesson', body: 'Synthetic text content.' };
      await assert.rejects(() => catalog.mutate(proof, randomUUID(), { action: 'EDIT', courseId: id, expectedRevision: 1, title: 'Title', lessons: [lesson, lesson] }), e => e.getStatus() === 400);
      await assert.rejects(() => catalog.mutate(proof, randomUUID(), { ...create, score: 100 }), e => e.getStatus() === 400);
      draft = await catalog.mutate(proof, randomUUID(), { action: 'EDIT', courseId: id, expectedRevision: 1, title: create.title, lessons: [lesson] });
      assert.equal(draft.revision, 2);
    });
    let published;
    await t.test('concurrent publication allows one version; published content is immutable', async () => {
      const request = { action: 'PUBLISH', courseId: id, expectedRevision: 2 };
      const results = await Promise.allSettled([catalog.mutate(proof, randomUUID(), request), catalog.mutate(proof, randomUUID(), request)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(results.find(r => r.status === 'rejected').reason.getStatus(), 409);
      published = results.find(r => r.status === 'fulfilled').value;
      assert.equal(published.publishedRevision, 3);
      await assert.rejects(() => catalog.mutate(proof, randomUUID(), { action: 'EDIT', courseId: id, expectedRevision: 3, title: 'Changed', lessons: [] }), e => e.getStatus() === 409);
      await assert.rejects(() => isolated.query('UPDATE learning_course_version SET title=$1 WHERE course_id=$2', ['Changed', id]));
      await assert.rejects(() => isolated.query('DELETE FROM learning_course_version WHERE course_id=$1', [id]));
    });
    await t.test('archiving retains published evidence and rejects later mutations', async () => {
      const archived = await catalog.mutate(proof, randomUUID(), { action: 'ARCHIVE', courseId: id, expectedRevision: 3 });
      assert.equal(archived.state, 'ARCHIVED');
      assert.equal(archived.publishedRevision, 3);
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_course_version WHERE course_id=$1', [id])).rows[0].n, 1);
      await assert.rejects(() => catalog.mutate(proof, randomUUID(), { action: 'ARCHIVE', courseId: id, expectedRevision: 4 }), e => e.getStatus() === 409);
    });
    await t.test('disclosure failure rolls back mutation, operation and audit', async () => {
      denied = 'DISCLOSE';
      const failedId = randomUUID(), failedOperation = randomUUID();
      const request = { action: 'CREATE', courseId: failedId, title: 'Synthetic rollback' };
      await assert.rejects(() => catalog.mutate(proof, failedOperation, request), e => e.getStatus() === 403);
      denied = null;
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_course WHERE id=$1', [failedId])).rows[0].n, 0);
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_catalog_operation WHERE operation_id=$1', [failedOperation])).rows[0].n, 0);
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_catalog_audit WHERE operation_id=$1', [failedOperation])).rows[0].n, 0);
      await catalog.mutate(proof, failedOperation, request);
    });
    await t.test('uncertain commit recovers using the same identity without another audit', async () => {
      const unknownId = randomUUID(), unknownOperation = randomUUID();
      const request = { action: 'CREATE', courseId: unknownId, title: 'Synthetic uncertain response' };
      const uncertainPool = { async connect() {
        const client = await isolated.connect();
        return { release: () => client.release(), async query(sql, values) {
          const result = await client.query(sql, values);
          if (sql === 'COMMIT') throw new Error('Synthetic lost acknowledgement');
          return result;
        } };
      } };
      await assert.rejects(() => new LearningCatalog(uncertainPool, authority).mutate(proof, unknownOperation, request), e => e.getStatus() === 503);
      const result = await catalog.mutate(proof, unknownOperation, request);
      assert.equal(result.id, unknownId);
      assert.equal((await isolated.query('SELECT count(*)::int AS n FROM learning_catalog_audit WHERE operation_id=$1', [unknownOperation])).rows[0].n, 1);
    });
  } finally { await isolated.end(); }
});
