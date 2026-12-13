const assert = require('node:assert/strict');
const { randomUUID, generateKeyPairSync, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { JobPublication, ApplicationSubmission, ApplicationManagement } = require('../dist/marketplace');
const { Offers } = require('../dist/offers');
const { Contracts } = require('../../contract/dist/contracts');

test('offer acceptance reserves capacity and creates immutable recoverable Contract assignments', async () => {
  assert.equal(new URL(process.env.MARKETPLACE_TEST_DATABASE_URL).pathname, '/gigzlk_marketplace_test');
  assert.equal(new URL(process.env.CONTRACT_TEST_DATABASE_URL).pathname, '/gigzlk_contract_test');
  const market = new Pool({ connectionString: process.env.MARKETPLACE_TEST_DATABASE_URL });
  const contract = new Pool({ connectionString: process.env.CONTRACT_TEST_DATABASE_URL });
  let app;
  try {
    for (const migration of ['001_job_publication_application_submission.sql', '002_job_lifecycle.sql',
      '003_application_management.sql', '004_offers.sql']) {
      await market.query(readFileSync('migrations/' + migration, 'utf8'));
    }
    await contract.query(readFileSync('../contract/migrations/001_accepted_contract.sql', 'utf8'));
    const publisher = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const worker = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const secondWorker = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const stranger = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const jobs = new JobPublication(market);
    const applications = new ApplicationSubmission(market);
    const management = new ApplicationManagement(market);
    const offers = new Offers(market);
    const job = await jobs.publish(publisher, { requestId: randomUUID(), title: 'Design',
      description: 'Market poster', budgetMinor: 300000 });
    const application = await applications.submit(worker, { jobId: job.id, message: 'Available' });
    const secondApplication = await applications.submit(secondWorker, { jobId: job.id, message: 'Available too' });
    const command = (applicationId) => ({
      requestId: randomUUID(), applicationId, expectedJobRevision: 1, expectedApplicationRevision: 1,
      terms: 'Deliver a print-ready poster', grossMinor: '300000', currency: 'LKR',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    const rejected = status => error => error.getStatus() === status;
    await assert.rejects(() => offers.create(stranger, command(application.id)), rejected(404));
    await assert.rejects(() => offers.create(publisher, { ...command(application.id), grossMinor: '-1' }), rejected(400));

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const bearer = principal => {
      const now = Math.floor(Date.now() / 1000);
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
      const input = encode({ alg: 'RS256', typ: 'at+jwt', kid: 'test' }) + '.' +
        encode({ iss: 'auth-test', aud: 'marketplace', sub: principal.accountId, sid: randomUUID(),
          jti: randomUUID().replaceAll('-', ''), iat: now, exp: now + 300, auth_time: now, amr: ['pwd'] });
      return input + '.' + sign('sha256', Buffer.from(input), privateKey).toString('base64url');
    };
    // Synthetic write authority. Auth/User adapter integration is verified separately.
    app = await NestFactory.create(MarketplaceHttpModule.withOptions({
      pool: market, issuer: 'auth-test', keys: { async get(kid) { return kid === 'test' ? publicKey : null; } },
      writeAuthority: { async requireWrite() {} },
    }), { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const endpoint = (await app.getUrl()) + '/internal/v1/marketplace/offers';
    const post = async (suffix, principal, body) => {
      const response = await fetch(endpoint + suffix, {
        method: 'POST', headers: { Authorization: 'Bearer ' + bearer(principal), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const input = command(application.id);
    const first = await post('', publisher, input);
    assert.equal(first.status, 201);
    const offer = first.body;
    assert.equal((await offers.create(publisher, input)).id, offer.id);
    await assert.rejects(() => offers.create(publisher, { ...input, terms: 'Changed' }), rejected(409));
    await assert.rejects(() => offers.read(stranger, offer.id), rejected(404));
    assert.equal((await post('/' + offer.id + '/decision', publisher,
      { action: 'ACCEPT', expectedRevision: 1 })).status, 404);
    const secondOffer = await offers.create(publisher, command(secondApplication.id));
    const results = await Promise.all([
      offers.decide(worker, offer.id, 1, 'ACCEPT').then(value => ({ value }), error => ({ error })),
      offers.decide(secondWorker, secondOffer.id, 1, 'ACCEPT').then(value => ({ value }), error => ({ error })),
    ]);
    assert.equal(results.filter(result => result.value).length, 1);
    assert.equal(results.find(result => result.error).error.getStatus(), 409);
    const accepted = results.find(result => result.value).value;
    const acceptedWorker = accepted.workerId === worker.accountId ? worker : secondWorker;
    const httpRetry = await post('/' + accepted.id + '/decision', acceptedWorker, { action: 'ACCEPT', expectedRevision: 1 });
    assert.equal(httpRetry.status, 200);
    assert.equal(httpRetry.body.state, 'ACCEPTED');
    assert.equal((await offers.decide(acceptedWorker, accepted.id, 1, 'ACCEPT')).acceptedAt.getTime(),
      accepted.acceptedAt.getTime());
    assert.equal((await market.query('SELECT count(*)::int AS n FROM marketplace_contract_handoff')).rows[0].n, 1);
    await assert.rejects(() => management.transition(acceptedWorker, accepted.applicationId, 2, 'WITHDRAW'), rejected(409));
    await assert.rejects(() => market.query(
      "UPDATE marketplace_offer SET terms = 'tamper' WHERE id = $1", [accepted.id]));
    await assert.rejects(() => market.query(
      "UPDATE marketplace_contract_handoff SET payload = '{}' WHERE offer_id = $1", [accepted.id]));

    let sourceFailure = false;
    let altered = false;
    const contracts = new Contracts(contract, {
      async resolveAcceptedOffer(id) {
        if (sourceFailure) throw new Error('TEST_SOURCE_UNAVAILABLE');
        const evidence = await offers.acceptedOffer(id);
        return altered ? { ...evidence, grossMinor: '1' } : evidence;
      },
    }, {
      async requireOperation(proof) {
        if (proof !== 'TEST_AUTHORIZED_SERVICE') throw new Error('TEST_UNAUTHORIZED');
      },
    }, {assertCurrent(binding) { // Synthetic local fence; real persisted acceptance source.
      assert.ok(Object.isFrozen(binding)); assert.match(binding.snapshotDigest,/^[a-f0-9]{64}$/);
    }});
    await assert.rejects(() => contracts.recordAcceptedOffer('untrusted', accepted.id));
    sourceFailure = true;
    await assert.rejects(() => contracts.recordAcceptedOffer('TEST_AUTHORIZED_SERVICE', accepted.id));
    assert.equal((await contract.query('SELECT count(*)::int AS n FROM accepted_contract')).rows[0].n, 0);
    sourceFailure = false;
    const [one, two] = await Promise.all([
      contracts.recordAcceptedOffer('TEST_AUTHORIZED_SERVICE', accepted.id),
      contracts.recordAcceptedOffer('TEST_AUTHORIZED_SERVICE', accepted.id),
    ]);
    assert.deepEqual(one, two);
    assert.equal(one.state, 'CONTRACT_ACCEPTED');
    assert.equal(one.terms.grossMinor, '300000');
    assert.equal(one.terms.currency, 'LKR');
    assert.equal(one.workerAccountId, acceptedWorker.accountId);
    assert.equal(one.publisherAccountId, publisher.accountId);
    assert.deepEqual(await contracts.assignment('TEST_AUTHORIZED_SERVICE', one.assignmentId), one);
    await assert.rejects(() => contracts.assignment('untrusted', one.assignmentId));
    altered = true;
    await assert.rejects(() => contracts.recordAcceptedOffer('TEST_AUTHORIZED_SERVICE', accepted.id), rejected(409));
    await assert.rejects(() => contract.query('UPDATE accepted_contract SET payload = $1', ['{}']));
    await assert.rejects(() => contract.query('DELETE FROM accepted_contract'));
    assert.equal((await contract.query('SELECT count(*)::int AS n FROM accepted_contract')).rows[0].n, 1);

    // Decline is idempotent and never creates accepted evidence.
    const losing = results[0].error ? { worker, offer } : { worker: secondWorker, offer: secondOffer };
    assert.equal((await offers.decide(losing.worker, losing.offer.id, 1, 'DECLINE')).state, 'DECLINED');
    assert.equal((await offers.decide(losing.worker, losing.offer.id, 1, 'DECLINE')).revision, 2);
    await assert.rejects(() => offers.decide(losing.worker, losing.offer.id, 1, 'ACCEPT'), rejected(409));

    const newJob = await jobs.publish(publisher, { requestId: randomUUID(), title: 'Second',
      description: 'Second poster', budgetMinor: 100 });
    const newApplication = await applications.submit(worker, { jobId: newJob.id, message: 'Ready' });
    const staleOffer = await offers.create(publisher, command(newApplication.id));
    await management.transition(worker, newApplication.id, 1, 'WITHDRAW');
    await assert.rejects(() => offers.decide(worker, staleOffer.id, 1, 'ACCEPT'), rejected(409));
    const thirdApplication = await applications.submit(secondWorker, { jobId: newJob.id, message: 'Here' });
    const closedOffer = await offers.create(publisher, command(thirdApplication.id));
    await jobs.close(publisher, newJob.id, 1);
    await assert.rejects(() => offers.decide(secondWorker, closedOffer.id, 1, 'ACCEPT'), rejected(409));

    const expiryJob = await jobs.publish(publisher, { requestId: randomUUID(), title: 'Expiry',
      description: 'Deadline', budgetMinor: 100 });
    const expiryApplication = await applications.submit(worker, { jobId: expiryJob.id, message: 'Here' });
    const expiring = await offers.create(publisher, {
      ...command(expiryApplication.id), expiresAt: new Date(Date.now() + 500).toISOString(),
    });
    await new Promise(resolve => setTimeout(resolve, 600));
    await assert.rejects(() => offers.decide(worker, expiring.id, 1, 'ACCEPT'), rejected(409));
    assert.equal((await offers.read(worker, expiring.id)).expired, true);
    const recoveryJob = await jobs.publish(publisher, { requestId: randomUUID(), title: 'Recovery',
      description: 'Lost acknowledgement', budgetMinor: 100 });
    const recoveryApplication = await applications.submit(worker, { jobId: recoveryJob.id, message: 'Here' });
    const recoveryOffer = await offers.create(publisher, command(recoveryApplication.id));
    const lostCommitOffers = new Offers({
      async connect() {
        const client = await market.connect();
        return {
          async query(sql, values) {
            const result = await client.query(sql, values);
            if (sql === 'COMMIT') throw new Error('TEST_LOST_COMMIT_ACK');
            return result;
          },
          release: client.release.bind(client),
        };
      },
    });
    await assert.rejects(() => lostCommitOffers.decide(worker, recoveryOffer.id, 1, 'ACCEPT'));
    const recoveredAcceptance = await offers.decide(worker, recoveryOffer.id, 1, 'ACCEPT');
    assert.equal(recoveredAcceptance.state, 'ACCEPTED');
    altered = false;
    let captured;
    const lostContractCommit = new Contracts({
      async query(sql, values) {
        const result = await contract.query(sql, values);
        if (sql.startsWith('INSERT')) {
          captured = result.rows[0];
          throw new Error('TEST_LOST_CONTRACT_COMMIT_ACK');
        }
        return result;
      },
    }, {
      resolveAcceptedOffer: id => offers.acceptedOffer(id),
    }, { async requireOperation(proof) { assert.equal(proof, 'TEST_AUTHORIZED_SERVICE'); } });
    await assert.rejects(() => lostContractCommit.recordAcceptedOffer('TEST_AUTHORIZED_SERVICE', recoveryOffer.id));
    const recoveredContract = await contracts.recordAcceptedOffer('TEST_AUTHORIZED_SERVICE', recoveryOffer.id);
    assert.equal(recoveredContract.assignmentId, captured.assignmentId);
    assert.equal(recoveredContract.contractId, captured.contractId);
  } finally {
    await app?.close();
    await market.end();
    await contract.end();
  }
});
