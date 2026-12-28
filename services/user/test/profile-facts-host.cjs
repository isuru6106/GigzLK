const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID } = require('node:crypto');
const { createUserProfileFactsHostBinding } = require('../dist/profile-facts-host-binding');
const { HttpException } = require('@nestjs/common');
const env = { NODE_ENV: 'test', CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION' };
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const registration = { issuer: 'urn:test:bff', subject: 'urn:test:bff', audience: 'urn:test:user', keys: new Map([['test', keys.publicKey]]) };
const request = {}, accountId = randomUUID(), sessionId = randomUUID();
const evidence = () => ({ accountId, sessionId, audience: 'MARKETPLACE', async requireCurrent() {} });
const unavailable = e => e.getStatus() === 503 && e.getResponse().code === 'AUTH_UNAVAILABLE';
const setup = (ports = {}, limits) => createUserProfileFactsHostBinding(env, registration, {
  assertCurrent() {}, async resolveSession() { return evidence(); }, ...ports,
}, limits).create({});

test('profile-facts host requires explicit non-production profile and complete authority', () => {
  for (const configuration of [{}, { ...env, NODE_ENV: 'production' }, { ...env, CORE_SPINE_RUNTIME_PROFILE: 'DISABLED' }]) {
    assert.throws(() => createUserProfileFactsHostBinding(configuration, registration, { assertCurrent() {}, async resolveSession() { return evidence(); } }), unavailable);
  }
  assert.throws(() => createUserProfileFactsHostBinding(env, registration, {}), unavailable);
  assert.throws(() => setup({ assertCurrent: async () => {} }), unavailable);
  assert.throws(() => setup({}, { timeoutMs: 1501, maxInFlight: 1 }), unavailable);
});
test('host permits only exact current account and revalidates before and after read', async () => {
  const stages = [];
  const authority = setup({ async resolveSession() { return { ...evidence(), async requireCurrent() { stages.push('check'); } }; } });
  const value = await authority.withEligibilityAccount(request, accountId, async () => { stages.push('read'); return { eligible: true }; });
  assert.deepEqual(value, { eligible: true });
  assert.deepEqual(stages, ['check', 'read', 'check']);
  await assert.rejects(() => authority.withEligibilityAccount(request, randomUUID(), async () => assert.fail()), e => e.getStatus() === 403);
  await assert.rejects(() => authority.authenticate(request), e => e.getStatus() === 403);
});
test('production process cannot be enabled through a supplied development configuration', () => {
  const before = process.env.NODE_ENV;
  try { process.env.NODE_ENV = 'production'; assert.throws(() => setup(), unavailable); }
  finally { if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before; }
});
test('missing/malformed session, browser identity and extra roles do not establish authority', async () => {
  for (const value of [null, { ...evidence(), accountId: 'not-uuid' }, { ...evidence(), sessionId: 'not-uuid' },
    { ...evidence(), audience: 'ADMIN' }, { accountId, role: 'ADMIN', mfa: true }]) {
    const authority = setup({ async resolveSession() { return value; } });
    await assert.rejects(() => authority.withEligibilityAccount({ headers: { 'x-role': 'ADMIN', 'x-account-id': accountId } }, accountId, async () => assert.fail()), unavailable);
  }
});
test('registration revocation during SQL read withholds result', async () => {
  let current = true;
  const authority = setup({ assertCurrent() { if (!current) throw Error('PRIVATE_REGISTRATION'); } });
  await assert.rejects(() => authority.withEligibilityAccount(request, accountId, async () => { current = false; return { private: 'must not disclose' }; }), unavailable);
});
test('session revocation during SQL read withholds result and sanitizes provider failure', async () => {
  let valid = true;
  const authority = setup({ async resolveSession() { return { ...evidence(), async requireCurrent() { if (!valid) throw Error('PRIVATE_SESSION'); } }; } });
  await assert.rejects(() => authority.withEligibilityAccount(request, accountId, async () => { valid = false; return {}; }), unavailable);
  await assert.rejects(() => setup({ async resolveSession() { throw Error('SECRET_DEPENDENCY'); } }).withEligibilityAccount(request, accountId, async () => ({})), unavailable);
});
test('provider HTTP errors retain only fixed denial classification, never raw details', async () => {
  for (const [status, code] of [[401, 'SESSION_INVALID'], [403, 'PROFILE_FACTS_DENIED'], [503, 'AUTH_UNAVAILABLE'], [500, 'AUTH_UNAVAILABLE']]) {
    const authority = setup({ async resolveSession() { throw new HttpException({ code: 'PRIVATE_TOKEN', accountId, message: 'PRIVATE_PROVIDER_DETAIL' }, status); } });
    await assert.rejects(() => authority.withEligibilityAccount(request, accountId, async () => ({})), error => {
      assert.deepEqual(error.getResponse(), { code }); return true;
    });
  }
});
test('per-request immutable evidence is isolated even when host returns a mutable object', async () => {
  const first = evidence(), next = evidence(); next.accountId = randomUUID();
  let calls = 0, resume;
  const wait = new Promise(resolve => { resume = resolve; });
  const authority = setup({ async resolveSession() { return calls++ ? next : first; } });
  const a = authority.withEligibilityAccount(request, accountId, async () => { await wait; return 'original'; });
  await new Promise(resolve => setImmediate(resolve));
  first.accountId = randomUUID(); first.requireCurrent = async () => assert.fail('Mutable replacement must not be used');
  assert.equal(await authority.withEligibilityAccount(request, next.accountId, async () => 'second'), 'second');
  resume(); assert.equal(await a, 'original');
});
test('timeout retains capacity until ignored-abort dependency settles; no late SQL read or unhandled rejection', async () => {
  let rejectLate, reads = 0;
  const pending = new Promise((_, reject) => { rejectLate = reject; });
  const authority = setup({ async resolveSession() { return pending; } }, { timeoutMs: 20, maxInFlight: 1 });
  await assert.rejects(() => authority.withEligibilityAccount(request, accountId, async () => { reads++; }), unavailable);
  await assert.rejects(() => authority.withEligibilityAccount(request, accountId, async () => { reads++; }), unavailable);
  rejectLate(Error('LATE_PRIVATE_FAILURE'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 0);
});
