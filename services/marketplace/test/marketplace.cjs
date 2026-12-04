const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { Pool } = require('pg');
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
  } finally {
    await pool.end();
  }
});
