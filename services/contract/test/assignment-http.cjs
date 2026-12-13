const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { Contracts } = require('../dist/contracts');
const { ContractHttpModule } = require('../dist/contract-http.module');
const { OperationsAssignmentAuthority } = require('../dist/operations-assignment-authority');

test('Contract lookup transport with real PostgreSQL replay protection', async t => {
  assert.equal(new URL(process.env.CONTRACT_TEST_DATABASE_URL).pathname, '/gigzlk_contract_transport_test');
  const pool = new Pool({ connectionString: process.env.CONTRACT_TEST_DATABASE_URL });
  const apps = [];
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const identity = 'urn:gigzlk:local:service:operations';
  const audience = 'urn:gigzlk:local:contract';
  const trust = { issuer: identity, subject: identity, audience, keys: new Map([['operations', publicKey]]) };
  const id = randomUUID();
  const expected = { assignmentId: id, contractId: randomUUID(), workerAccountId: randomUUID(),
    publisherAccountId: randomUUID(), state: 'CONTRACT_ACCEPTED', revision: 1, acceptedContractRevision: 1 };
  let scope = true;
  let scopeCalls = 0;
  const authority = new OperationsAssignmentAuthority(pool, trust, async resource => {
    scopeCalls++;
    assert.match(resource, /^[0-9a-f-]{36}$/);
    return scope;
  });
  const token = (changes = {}, headerText) => {
    const now = Math.floor(Date.now() / 1000);
    const encode = value => Buffer.from(value).toString('base64url');
    const input = encode(headerText || JSON.stringify({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'operations' })) + '.' +
      encode(JSON.stringify({ iss: identity, sub: identity, aud: audience, iat: now, exp: now + 30,
        jti: randomUUID().replaceAll('-', ''), ...changes }));
    return input + '.' + sign('sha256', Buffer.from(input), privateKey).toString('base64url');
  };
  const proof = value => ({ method: 'GET', url: '/internal/v1/contracts/assignments/' + id,
    rawHeaders: ['Authorization', 'Bearer ' + value] });
  const start = async (lookupPool = pool, auth = authority) => {
    const app = await NestFactory.create(ContractHttpModule.withOptions({ pool: lookupPool, authority: auth }),
      { logger: false, abortOnError: false });
    apps.push(app);
    await app.listen(0, '127.0.0.1');
    return await app.getUrl();
  };
  try {
    for (const migration of ['001_accepted_contract.sql', '002_service_assertion_replay.sql']) {
      await pool.query(readFileSync(join(__dirname, '../migrations', migration), 'utf8'));
    }
    await pool.query(`INSERT INTO accepted_contract (id, assignment_id, source_offer_id, publisher_id, worker_id, payload)
      VALUES ($1, $2, $3, $4, $5, $6)`, [expected.contractId, id, randomUUID(),
      expected.publisherAccountId, expected.workerAccountId, JSON.stringify({ privateTerms: 'must not be returned' })]);
    const base = await start();
    const get = async (assertion, suffix = id, method = 'GET', origin = base) => {
      const response = await fetch(origin + '/internal/v1/contracts/assignments/' + suffix, {
        method, headers: assertion ? { Authorization: 'Bearer ' + assertion } : {},
      });
      return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
    };
    await t.test('returns only agreed context and no-store; fresh retries succeed', async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await get(token());
        assert.equal(result.status, 200);
        assert.equal(result.cache, 'no-store');
        assert.deepEqual(result.body, expected);
      }
    });
    await t.test('concurrent replay admits one request and survives authority recreation', async () => {
      const assertion = token();
      const results = await Promise.all([get(assertion), get(assertion)]);
      assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
      const denied = results.find(r => r.status === 401);
      assert.equal(denied.body.code, 'SERVICE_AUTH_INVALID');
      assert.equal(denied.cache, 'no-store');
      const restartedPool = new Pool({ connectionString: process.env.CONTRACT_TEST_DATABASE_URL });
      try {
        const restarted = new OperationsAssignmentAuthority(restartedPool, trust, async () => true);
        await assert.rejects(() => restarted.requireOperation(proof(assertion), 'READ_ASSIGNMENT', id),
          e => e.getStatus() === 401 && e.getResponse().code === 'SERVICE_AUTH_INVALID');
        assert.equal((await pool.query('SELECT count(*)::int AS n FROM contract_service_assertion_replay WHERE jti = $1',
          [JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url')).jti])).rows[0].n, 1);
      } finally { await restartedPool.end(); }
    });
    await t.test('rejects Auth/user audiences and invalid proofs before resource authorization', async () => {
      const before = scopeCalls;
      for (const assertion of [undefined, token({ aud: 'urn:gigzlk:local:auth' }), token({ aud: 'marketplace' }),
        token({ iss: 'other' }), token({ sub: 'other' }), token({ exp: 0 }), token({ jti: 'BAD' }),
        token({ iat: 0, exp: 30 }), token({ exp: Math.floor(Date.now() / 1000) + 120 }),
        token({}, '{"alg":"RS256","typ":"gigzlk-service-assertion+jwt","kid":"operations","kid":"operations"}'),
        token().replace(/\.[^.]+$/, '.AAAA')]) {
        const result = await get(assertion);
        assert.equal(result.status, 401);
        assert.equal(result.body.code, 'SERVICE_AUTH_INVALID');
      }
      assert.equal(scopeCalls, before);
      const duplicate = proof(token());
      duplicate.rawHeaders.push('authorization', 'Bearer ' + token());
      await assert.rejects(() => authority.requireOperation(duplicate, 'READ_ASSIGNMENT', id), e => e.getStatus() === 401);
    });
    await t.test('denies acceptance recording, aliases and resources outside explicit scope', async () => {
      const contracts = new Contracts(pool, { async resolveAcceptedOffer() { assert.fail('Must not reach acceptance source'); } }, authority);
      await assert.rejects(() => contracts.recordAcceptedOffer(proof(token()), randomUUID()),
        e => e.getStatus() === 403 && e.getResponse().code === 'SERVICE_ACCESS_DENIED');
      assert.equal((await get(token(), id + '?alias=1')).body.code, 'SERVICE_ACCESS_DENIED');
      assert.equal((await get(token(), id, 'POST')).status, 404);
      scope = false;
      const result = await get(token());
      assert.equal(result.status, 403);
      assert.equal(result.body.code, 'SERVICE_ACCESS_DENIED');
      scope = true;
    });
    await t.test('pending handoff, replacement, completion and membership names are not lookup grant aliases',async()=>{
      const {PENDING_CONTRACT_ACTIONS,resolveContractRead}=require('../dist/contract-scopes');
      for(const action of PENDING_CONTRACT_ACTIONS) await assert.rejects(
        ()=>authority.requireOperation(proof(token()),action,id),e=>e.getStatus()===403 && e.getResponse().code==='SERVICE_ACCESS_DENIED');
      for(const name of ['payment','reviews','chat','notification','dispute','learning','crew','ml']) {
        const denied=await get(token({iss:'urn:gigzlk:test:unregistered:'+name}));assert.equal(denied.status,401);
      }
      assert.equal(resolveContractRead('GET','/internal/v1/contracts/assignments/'+id+'?fields=all'),undefined);
      await assert.rejects(()=>authority.requireOperation({...proof(token()),url:'/internal/v1/contracts/__unregistered'},'READ_ASSIGNMENT',undefined),e=>e.getStatus()===403);
      assert.equal(resolveContractRead('POST','/internal/v1/contracts/assignments/'+id),undefined);
      assert.deepEqual(resolveContractRead('GET','/internal/v1/contracts/assignments/'+id),{action:'READ_ASSIGNMENT',assignmentId:id});
      assert.equal((await get(token(),id+'/membership')).status,404);
      assert.equal((await get(token(),id+'/completion')).status,404);
    });
    await t.test('distinguishes malformed and missing identifiers without caching', async () => {
      for (const [identifier, status, code] of [['bad', 400, 'INVALID_ASSIGNMENT_ID'],
        [randomUUID(), 404, 'ASSIGNMENT_NOT_FOUND']]) {
        const result = await get(token(), identifier);
        assert.equal(result.status, status);
        assert.equal(result.body.code, code);
        assert.equal(result.cache, 'no-store');
      }
    });
    await t.test('fails closed on replay, resource-policy and lookup outages', async () => {
      const brokenReplay = new OperationsAssignmentAuthority({ async query() { throw new Error('PRIVATE_DB_ERROR'); } }, trust, async () => true);
      const brokenScope = new OperationsAssignmentAuthority(pool, trust, async () => { throw new Error('PRIVATE_POLICY_ERROR'); });
      for (const auth of [brokenReplay, brokenScope]) {
        const origin = await start(pool, auth);
        const result = await get(token(), id, 'GET', origin);
        assert.equal(result.status, 503);
        assert.equal(result.body.code, 'CONTRACT_UNAVAILABLE');
        assert.equal(result.cache, 'no-store');
        assert.doesNotMatch(JSON.stringify(result.body), /PRIVATE_/);
      }
      for (const lookup of [
        { async query() { throw new Error('PRIVATE_LOOKUP_ERROR'); } },
        { async query() { return { rows: [{ ...expected, publisherAccountId: expected.workerAccountId }] }; } },
      ]) {
        const origin = await start(lookup);
        const result = await get(token(), id, 'GET', origin);
        assert.equal(result.status, 503);
        assert.equal(result.body.code, 'CONTRACT_UNAVAILABLE');
        assert.doesNotMatch(JSON.stringify(result.body), /PRIVATE_/);
      }
    });
    await t.test('rechecks expiry after a delayed policy and keeps consumed proof', async () => {
      const assertion = token();
      const originalNow = Date.now;
      const delayed = new OperationsAssignmentAuthority(pool, trust, async () => {
        Date.now = () => originalNow() + 40000;
        return true;
      });
      try {
        await assert.rejects(() => delayed.requireOperation(proof(assertion), 'READ_ASSIGNMENT', id),
          e => e.getStatus() === 401 && e.getResponse().code === 'SERVICE_AUTH_INVALID');
      } finally { Date.now = originalNow; }
      await assert.rejects(() => authority.requireOperation(proof(assertion), 'READ_ASSIGNMENT', id),
        e => e.getStatus() === 401);
    });
    await t.test('rejects missing scope/key configuration and snapshots registered keys', async () => {
      assert.throws(() => new OperationsAssignmentAuthority(pool, trust, undefined));
      const weak = generateKeyPairSync('rsa', { modulusLength: 1024 });
      assert.throws(() => new OperationsAssignmentAuthority(pool, { ...trust, keys: new Map([['weak', weak.publicKey]]) }, async () => true));
      trust.keys.clear();
      assert.equal((await get(token())).status, 200);
    });
  } finally {
    for (const app of apps.reverse()) await app.close();
    await pool.end();
  }
});
