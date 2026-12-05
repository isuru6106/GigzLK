const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { test } = require('node:test');
const { MarketplaceServiceAssertionSigner } = require('../dist/marketplace-service-assertion-signer');
const { validateServiceAssertion } = require('../../auth/dist/service-auth/assertion-validator');

test('fresh assertions validate under Auth and cannot change caller identity', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const identity = { issuer: 'marketplace-service', subject: 'marketplace-service', audience: 'auth', kid: 'test' };
  const signer = new MarketplaceServiceAssertionSigner(identity, privateKey);
  identity.issuer = 'changed';
  const trusted = new Map([['marketplace-service', {
    issuer: 'marketplace-service', subject: 'marketplace-service', audience: 'auth',
    keys: new Map([['test', publicKey]]),
  }]]);
  const first = validateServiceAssertion(await signer.issue(new AbortController().signal), trusted);
  const second = validateServiceAssertion(await signer.issue(new AbortController().signal), trusted);
  assert.equal(first.issuer, 'marketplace-service');
  assert.notEqual(first.jti, second.jti);
  assert.equal(first.expiresAt - first.issuedAt, 30);
  await assert.rejects(() => signer.issue(AbortSignal.abort()));
});

test('Auth admission persists replay protection and limits Marketplace to session checks', async () => {
  const { DatabaseService } = require('../../auth/dist/database.service');
  const { AssertionAdmissionService } = require('../../auth/dist/service-auth/assertion-admission.service');
  const { AssertionReplayService } = require('../../auth/dist/service-auth/assertion-replay.service');
  const { InternalAuthHttpService } = require('../../auth/dist/service-auth/internal-auth-http.service');
  assert.equal(new URL(process.env.DATABASE_URL).pathname, '/gigzlk_auth_ci');
  const db = new DatabaseService();
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const issuer = 'marketplace-' + require('node:crypto').randomUUID();
  const identity = { issuer, subject: issuer, audience: 'auth', kid: 'test' };
  const trusted = new Map([[issuer, { ...identity, keys: new Map([['test', publicKey]]) }]]);
  const signer = new MarketplaceServiceAssertionSigner(identity, privateKey);
  const previous = process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;
  process.env.AUTH_MARKETPLACE_SERVICE_ISSUER = issuer;
  try {
    const admission = new AssertionAdmissionService(
      { validate: token => validateServiceAssertion(token, trusted) },
      new AssertionReplayService(db),
    );
    const http = new InternalAuthHttpService(admission);
    const token = await signer.issue(new AbortController().signal);
    const request = { method: 'POST', originalUrl: '/internal/v1/auth/session/check',
      rawHeaders: ['Authorization', 'Bearer ' + token] };
    let calls = 0;
    const operation = () => { calls++; return 'checked'; };
    assert.equal(await http.execute(request, operation, 'marketplace'), 'checked');
    await assert.rejects(() => http.execute(request, operation, 'marketplace'),
      e => e.getStatus() === 401);
    const fresh = await signer.issue(new AbortController().signal);
    await assert.rejects(() => http.execute({
      ...request, originalUrl: '/internal/v1/auth/login',
      rawHeaders: ['Authorization', 'Bearer ' + fresh],
    }, operation), e => e.getStatus() === 403);
    assert.equal(calls, 1);
  } finally {
    if (previous === undefined) delete process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;
    else process.env.AUTH_MARKETPLACE_SERVICE_ISSUER = previous;
    await db.client.serviceAssertionReplay.deleteMany({ where: { issuer } });
    await db.onModuleDestroy();
  }
});
