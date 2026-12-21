const assert = require('node:assert/strict');
const { randomUUID, generateKeyPairSync, sign } = require('node:crypto');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { ForbiddenException } = require('@nestjs/common');
const { JobDrafts } = require('../dist/job-drafts');
const { JobPublication, ApplicationSubmission } = require('../dist/marketplace');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { applyMigrations, migrationPlan } = require('../dist/migrations');

test('private Publisher drafts, atomic publication and retry recovery', async t => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const admin = new Pool({ connectionString: url.toString() });
  const schema = 'job_drafts_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const config = { connectionString: url.toString() };
  const pool = new Pool(config);
  const publisher = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const stranger = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const worker = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const jobs = new JobPublication(pool);
  const drafts = new JobDrafts(pool);
  const applications = new ApplicationSubmission(pool);
  const input = { requestId: randomUUID(), title: '  Private poster  ', description: '  Weekend print work  ', budgetMinor: 10000 };
  const status = code => error => error.getStatus() === code;
  const request = changes => ({ ...input, requestId: randomUUID(), ...changes });
  let first;
  let app;
  try {
    await t.test('adds migration 005 to tracked history without changing existing published rows', async () => {
      await pool.query(`CREATE TABLE marketplace_schema_migration (
        name text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())`);
      for (const migration of migrationPlan().slice(0, 4)) {
        await pool.query(migration.sql);
        await pool.query('INSERT INTO marketplace_schema_migration (name, checksum) VALUES ($1,$2)', [migration.name, migration.checksum]);
      }
      const old = await jobs.publish(publisher, request({ title: 'Existing published job' }));
      await applyMigrations(config);
      await pool.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000 WHERE id=true'); // Owned synthetic fixture budget.
      assert.deepEqual((await pool.query('SELECT state, revision, title FROM marketplace_job WHERE id=$1', [old.id])).rows[0],
        { state: 'OPEN', revision: 1, title: old.title });
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_schema_migration')).rows[0].n, migrationPlan().length);
      await applyMigrations(config);
    });
    await t.test('creates one draft for concurrent exact requests and protects original request binding', async () => {
      const results = await Promise.all([drafts.create(publisher, input), drafts.create(publisher, input)]);
      assert.deepEqual(results[0], results[1]);
      first = results[0];
      assert.equal(first.title, 'Private poster');
      assert.equal(first.state, 'DRAFT');
      assert.equal(first.revision, 1);
      assert.equal(first.jobId, null);
      for (const hidden of ['creation_snapshot', 'creationSnapshot', 'publicationRequestId', 'publication_request_id']) {
        assert.equal(Object.hasOwn(first, hidden), false);
      }
      await assert.rejects(() => drafts.create(publisher, { ...input, budgetMinor: 20000 }), status(409));
      await assert.rejects(() => pool.query("UPDATE marketplace_job_draft SET creation_snapshot='{}' WHERE id=$1", [first.id]));
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_job_draft')).rows[0].n, 1);
      for (const bad of [{ ...input, requestId: 'bad' }, { ...input, title: '' }, { ...input, description: '\ud800' },
        { ...input, budgetMinor: 0 }, { ...input, budgetMinor: 1.5 }, { ...input, title: 'a'.repeat(121) }]) {
        await assert.rejects(() => drafts.create(publisher, bad), status(400));
      }
    });
    await t.test('keeps drafts private and out of browsing/applications; pages only the owner history', async () => {
      assert.equal((await jobs.list(worker, 100)).items.some(row => row.id === first.id), false);
      await assert.rejects(() => applications.submit(worker, { jobId: first.id, message: 'Not yet public' }), status(404));
      await assert.rejects(() => drafts.read(stranger, first.id), status(404));
      assert.deepEqual(await drafts.list(stranger), { items: [], nextCursor: null });
      await drafts.create(publisher, request({ title: 'Second private draft' }));
      const one = await drafts.list(publisher, 1);
      const two = await drafts.list(publisher, 1, one.nextCursor);
      assert.equal(one.items.length, 1);
      assert.ok(one.nextCursor);
      assert.equal(two.items.length, 1);
      assert.notEqual(one.items[0].id, two.items[0].id);
      assert.equal(two.nextCursor, null);
    });
    await t.test('serializes competing edits and publishes only the accepted revision once', async () => {
      const values = [request({ title: 'Edited one' }), request({ title: 'Edited two' })];
      const edits = await Promise.allSettled(values.map(value => drafts.edit(publisher, first.id, 1, value)));
      assert.equal(edits.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(edits.find(result => result.status === 'rejected').reason.getStatus(), 409);
      const updated = await drafts.read(publisher, first.id);
      assert.equal(updated.revision, 2);
      assert.equal((await drafts.create(publisher, input)).title, updated.title);
      await assert.rejects(() => drafts.edit(stranger, first.id, 2, input), status(409));
      await assert.rejects(() => drafts.publish(publisher, first.id, 1), status(409));
      const published = await Promise.all([drafts.publish(publisher, first.id, 2), drafts.publish(publisher, first.id, 2)]);
      assert.deepEqual(published[0], published[1]);
      assert.equal(published[0].id, first.id);
      assert.equal(published[0].title, updated.title);
      assert.equal(published[0].state, 'OPEN');
      assert.equal((await drafts.read(publisher, first.id)).revision, 3);
      assert.equal((await drafts.create(publisher, input)).state, 'PUBLISHED');
      assert.equal((await jobs.list(worker, 100)).items.some(row => row.id === first.id), true);
      await applications.submit(worker, { jobId: first.id, message: 'Now available' });
      await assert.rejects(() => drafts.edit(publisher, first.id, 3, input), status(409));
      await assert.rejects(() => pool.query("UPDATE marketplace_job_draft SET title='tamper' WHERE id=$1", [first.id]));
      await assert.rejects(() => pool.query('DELETE FROM marketplace_job_draft WHERE id=$1', [first.id]));
      await jobs.close(publisher, first.id, 1);
      assert.equal((await drafts.publish(publisher, first.id, 2)).state, 'CLOSED');
      await assert.rejects(() => drafts.publish(publisher, first.id, 3), status(409));
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_job WHERE id=$1', [first.id])).rows[0].n, 1);
    });
    await t.test('allows one edit/publication winner for the same revision', async () => {
      const draft = await drafts.create(publisher, request());
      const results = await Promise.allSettled([
        drafts.edit(publisher, draft.id, 1, { ...input, title: 'Racing edit' }),
        drafts.publish(publisher, draft.id, 1),
      ]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(results.find(result => result.status === 'rejected').reason.getStatus(), 409);
      const current = await drafts.read(publisher, draft.id);
      if (current.state === 'DRAFT') {
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_job WHERE id=$1', [draft.id])).rows[0].n, 0);
        await drafts.publish(publisher, draft.id, current.revision);
      }
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_job WHERE id=$1', [draft.id])).rows[0].n, 1);
    });
    await t.test('rolls back before commit and recovers after a lost commit acknowledgement', async () => {
      const failing = mode => new JobDrafts({ async connect() {
        const client = await pool.connect();
        return { async query(sql, values) {
          const result = await client.query(sql, values);
          if ((mode === 'rollback' && sql.startsWith('UPDATE marketplace_job_draft SET state')) ||
              (mode === 'lost-ack' && sql === 'COMMIT')) throw new Error('TEST_ONLY_FAILURE');
          return result;
        }, release: client.release.bind(client) };
      } });
      const rolledBack = await drafts.create(publisher, request());
      await assert.rejects(() => failing('rollback').publish(publisher, rolledBack.id, 1));
      assert.equal((await drafts.read(publisher, rolledBack.id)).state, 'DRAFT');
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_job WHERE id=$1', [rolledBack.id])).rows[0].n, 0);
      await drafts.publish(publisher, rolledBack.id, 1);
      const uncertain = await drafts.create(publisher, request());
      await assert.rejects(() => failing('lost-ack').publish(publisher, uncertain.id, 1));
      assert.equal((await drafts.publish(publisher, uncertain.id, 1)).id, uncertain.id);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM marketplace_job WHERE id=$1', [uncertain.id])).rows[0].n, 1);
    });
    await t.test('refuses to adopt another publication on an identity collision', async () => {
      const draft = await drafts.create(publisher, request());
      const key = (await pool.query('SELECT publication_request_id AS key FROM marketplace_job_draft WHERE id=$1', [draft.id])).rows[0].key;
      const unrelated = await jobs.publish(publisher, request({ requestId: key, title: 'Unrelated publication' }));
      await assert.rejects(() => drafts.publish(publisher, draft.id, 1), status(409));
      assert.equal((await drafts.read(publisher, draft.id)).state, 'DRAFT');
      assert.notEqual(unrelated.id, draft.id);
    });

    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const issuer = 'urn:gigzlk:test:drafts:auth';
    let unavailable = false;
    const permissions = [];
    app = await NestFactory.create(MarketplaceHttpModule.withOptions({ pool, issuer,
      keys: { async get(kid) { return kid === 'drafts-test' ? publicKey : null; } },
      // Synthetic current Publisher policy. Production session/profile wiring remains pending.
      writeAuthority: { async requireWrite(principal, operation) {
        permissions.push(operation);
        if (unavailable) throw new Error('TEST_AUTH_UNAVAILABLE');
        if (![publisher.accountId, stranger.accountId].includes(principal.accountId)) {
          throw new ForbiddenException({ code: 'ACCESS_DENIED' });
        }
      } },
    }), { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/internal/v1/marketplace/job-drafts';
    const token = account => {
      const now = Math.floor(Date.now() / 1000);
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const data = encode({ alg: 'RS256', typ: 'at+jwt', kid: 'drafts-test' }) + '.' + encode({
        iss: issuer, sub: account, sid: randomUUID(), aud: 'marketplace', jti: randomUUID().replaceAll('-', ''),
        iat: now, exp: now + 300, auth_time: now - 1, amr: ['pwd'],
      });
      return data + '.' + sign('sha256', Buffer.from(data), privateKey).toString('base64url');
    };
    const call = async (path = '', method = 'GET', body, account = publisher.accountId) => {
      const response = await fetch(base + path, { method,
        headers: { 'Content-Type': 'application/json', ...(account && { Authorization: 'Bearer ' + token(account) }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
    };
    await t.test('implements authorized HTTP creation/edit/read/publication with current checks on retries', async () => {
      const created = await call('', 'POST', request());
      assert.equal(created.status, 201);
      assert.equal(created.cache, 'no-store');
      const id = created.body.id;
      assert.equal((await call('/' + id, 'GET', undefined, stranger.accountId)).status, 404);
      assert.equal((await call('', 'GET', undefined, stranger.accountId)).body.items.length, 0);
      assert.equal((await call('/' + id, 'PATCH', { expectedRevision: 1, title: 'Final poster',
        description: 'Final details', budgetMinor: 20000 })).body.revision, 2);
      const result = await call('/' + id + '/publish', 'POST', { expectedRevision: 2 });
      assert.equal(result.status, 200);
      assert.equal(result.body.id, id);
      assert.equal(result.body.state, 'OPEN');
      unavailable = true;
      for (const [path, method, body] of [['/' + id, 'GET'], ['', 'GET'], ['/' + id + '/publish', 'POST', { expectedRevision: 2 }]]) {
        const denied = await call(path, method, body);
        assert.equal(denied.status, 503);
        assert.equal(denied.body.code, 'AUTH_UNAVAILABLE');
      }
      unavailable = false;
      assert.equal((await call('/' + id + '/publish', 'POST', { expectedRevision: 2 })).body.id, id);
      assert.equal((await call('/' + id)).body.state, 'PUBLISHED');
      assert.ok(permissions.every(operation => operation === 'PUBLISH_JOB'));
    });
    await t.test('rejects worker/missing authority, forged fields, malformed inputs and stale mutations', async () => {
      assert.equal((await call('', 'POST', request(), worker.accountId)).status, 403);
      assert.equal((await call('', 'GET', undefined, null)).status, 401);
      assert.equal((await call('', 'POST', { ...request(), publisherId: stranger.accountId })).status, 400);
      assert.equal((await call('', 'POST', request({ title: '' }))).status, 400);
      for (const query of ['?limit=101', '?after=bad', '?state=DRAFT', '?limit=1&limit=2']) assert.equal((await call(query)).status, 400);
      assert.equal((await call('/bad')).status, 400);
      assert.equal((await call('/' + first.id, 'PATCH', { expectedRevision: 3, title: 'Too late', description: 'No edit', budgetMinor: 1 })).status, 409);
      assert.equal((await call('/' + first.id + '/publish', 'POST', { expectedRevision: 2, workerAccountId: worker.accountId })).status, 400);
    });
  } finally {
    if (app) await app.close();
    await pool.end();
    await admin.end();
    // This run's schema remains in the disposable database for inspection.
  }
});
