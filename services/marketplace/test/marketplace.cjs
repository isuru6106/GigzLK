const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { ApplicationSubmission, JobPublication } = require('../dist/marketplace');

test('publishes and accepts applications with exact retries and authorization checks', async () => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const pool = new Pool({ connectionString: url.href });
  try {
    const { rows: [database] } = await pool.query('SELECT current_database() AS name');
    assert.equal(database.name, 'gigzlk_marketplace_test');
    await pool.query(readFileSync(join(__dirname, '../migrations/001_job_publication_application_submission.sql'), 'utf8'));

    const jobs = new JobPublication(pool);
    const applications = new ApplicationSubmission(pool);
    const publisher = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const applicant = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const publication = {
      requestId: randomUUID(), title: '  Poster design  ',
      description: 'Create a poster for the weekend market.', budgetMinor: 300000,
    };
    const status = (value) => (error) => error.getStatus() === value;
    await assert.rejects(() => jobs.publish({ ...publisher, audience: 'ADMIN' }, publication), status(401));
    await assert.rejects(() => jobs.publish(publisher, { ...publication, budgetMinor: 1.1 }), status(400));
    await assert.rejects(() => jobs.publish(publisher, { ...publication, title: '\ud800' }), status(400));

    const [firstJob, repeatedJob] = await Promise.all([
      jobs.publish(publisher, publication), jobs.publish(publisher, publication),
    ]);
    assert.deepEqual(firstJob, repeatedJob);
    assert.equal(firstJob.title, 'Poster design');
    assert.equal(firstJob.publisherId, publisher.accountId);
    await assert.rejects(() => jobs.publish(publisher, { ...publication, title: 'Other' }), status(409));

    const command = { jobId: firstJob.id, message: 'I can deliver Friday.' };
    await assert.rejects(() => applications.submit(publisher, command), status(403));
    await assert.rejects(() => applications.submit(applicant, { ...command, jobId: randomUUID() }), status(404));

    const [firstApplication, repeatedApplication] = await Promise.all([
      applications.submit(applicant, command), applications.submit(applicant, command),
    ]);
    assert.deepEqual(firstApplication, repeatedApplication);
    assert.equal(firstApplication.applicantId, applicant.accountId);
    await assert.rejects(() => applications.submit(applicant, { ...command, message: 'Changed' }), status(409));
    const { rows: [counts] } = await pool.query(
      'SELECT (SELECT count(*)::int FROM marketplace_job) AS jobs, (SELECT count(*)::int FROM marketplace_application) AS applications',
    );
    assert.deepEqual(counts, { jobs: 1, applications: 1 });

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const issuer = 'urn:gigzlk:test:auth';
    const caller = randomUUID();
    const sessionId = randomUUID();
    const authorizations = [];
    let writeUnavailable = false;
    const http = await NestFactory.create(MarketplaceHttpModule.withOptions({
      pool,
      issuer,
      keys: { async get(kid) { return kid === 'test-key' ? publicKey : null; } },
      writeAuthority: {
        async requireWrite(principal, operation) {
          if (writeUnavailable) throw new Error('Test state store unavailable');
          authorizations.push({ principal, operation });
        },
      },
    }), { logger: false, abortOnError: false });

    try {
      await http.listen(0, '127.0.0.1');
      const endpoint = (await http.getUrl()) + '/internal/v1/marketplace/jobs';
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: issuer, aud: 'marketplace', sub: caller, sid: sessionId,
        jti: randomUUID().replaceAll('-', ''), iat: now, exp: now + 300,
        auth_time: now - 10, amr: ['pwd'],
      };
      const header = { alg: 'RS256', typ: 'at+jwt', kid: 'test-key' };
      const encode = (value) => Buffer.from(value).toString('base64url');
      const token = (value = claims, protectedHeader = JSON.stringify(header)) => {
        const data = encode(protectedHeader) + '.' + encode(JSON.stringify(value));
        return data + '.' + sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
      };
      const post = (url, data, bearer) => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) },
        body: JSON.stringify(data),
      });
      const input = { ...publication, requestId: randomUUID() };

      for (const invalidToken of [
        undefined,
        token({ ...claims, aud: ['marketplace'] }),
        token({ ...claims, iss: 'wrong-issuer' }),
        token({ ...claims, iat: now - 600, exp: now }),
        token(claims, '{"alg":"RS256","typ":"at+jwt","kid":"test-key","kid":"test-key"}'),
        token(claims, JSON.stringify({ ...header, kid: 'unknown-key' })),
        token().replace(/\.[^.]+$/, '.' + Buffer.alloc(256).toString('base64url')),
      ]) {
        const rejected = await post(endpoint, input, invalidToken);
        assert.equal(rejected.status, 401);
        assert.equal((await rejected.json()).code, 'SESSION_INVALID');
      }
      assert.equal(authorizations.length, 0);

      writeUnavailable = true;
      const unavailable = await post(endpoint, input, token());
      assert.equal(unavailable.status, 503);
      assert.equal((await unavailable.json()).code, 'AUTH_UNAVAILABLE');
      writeUnavailable = false;

      const forged = await post(endpoint, { ...input, publisherId: publisher.accountId }, token());
      assert.equal(forged.status, 400);
      await forged.json();
      const published = await post(endpoint, input, token());
      assert.equal(published.status, 201);
      assert.equal(published.headers.get('cache-control'), 'no-store');
      const job = await published.json();
      assert.equal(job.publisherId, caller);

      const submitted = await post(endpoint + '/' + job.id + '/applications',
        { message: command.message }, token({ ...claims, sub: applicant.accountId }));
      assert.equal(submitted.status, 201);
      assert.equal((await submitted.json()).applicantId, applicant.accountId);
      assert.deepEqual(authorizations.at(-1), {
        principal: { accountId: applicant.accountId, audience: 'MARKETPLACE',
          sessionId, expiresAt: claims.exp, authenticatedAt: claims.auth_time },
        operation: 'SUBMIT_APPLICATION',
      });
      const final = await pool.query(
        'SELECT (SELECT count(*)::int FROM marketplace_job) AS jobs, (SELECT count(*)::int FROM marketplace_application) AS applications',
      );
      assert.deepEqual(final.rows[0], { jobs: 2, applications: 2 });
    } finally {
      await http.close();
    }
  } finally {
    await pool.end();
  }
});
