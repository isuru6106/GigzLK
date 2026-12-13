// Fixture-only host. Started by operations-authority-rehearsal.cjs with disposable databases.
const { createRequire } = require('node:module');
const { join, resolve, dirname, basename } = require('node:path');
const { tmpdir } = require('node:os');
const { generateKeyPairSync, randomUUID, randomBytes } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const assert = require('node:assert/strict');
const repo = resolve(__dirname, '../..');
const authRoot = join(repo, 'services/auth');
const contractRoot = join(repo, 'services/contract');
const authRequire = createRequire(join(authRoot, 'package.json'));
const contractRequire = createRequire(join(contractRoot, 'package.json'));
authRequire('reflect-metadata');
const { NestFactory } = authRequire('@nestjs/core');
const { Pool } = contractRequire('pg');
const identity = 'urn:gigzlk:local:service:operations';
const authAudience = 'urn:gigzlk:local:auth';
const contractAudience = 'urn:gigzlk:local:contract';
let authApp, contractApp, contractAdmin, database, control, closing;
let authPort = 0, contractPort = 0;

const close = () => closing ??= (async () => {
  if (control) await new Promise(resolveClose => control.close(resolveClose));
  try { if (authApp) await authApp.close(); }
  finally {
    try { if (contractApp) await contractApp.close(); }
    finally {
      if (contractAdmin) await contractAdmin.end();
      if (database) await database.onModuleDestroy();
    }
  }
})();

async function main() {
  const directory = resolve(process.env.REHEARSAL_DIRECTORY || '');
  assert.equal(dirname(directory), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('gigzlk-authority-rehearsal-'));
  for (const [name, expected] of [['REHEARSAL_AUTH_DATABASE_URL', '/gigzlk_operations_auth_rehearsal'],
    ['REHEARSAL_CONTRACT_DATABASE_URL', '/gigzlk_operations_contract_rehearsal']]) {
    const url = new URL(process.env[name]); assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.pathname, expected);
  }
  // Child-process environment only. No live configuration files are read or changed.
  for (const name of Object.keys(process.env)) if (name.startsWith('AUTH_')) delete process.env[name];
  const service = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const deniedService = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const deniedIssuer = 'urn:gigzlk:test:service:ungranted';
  const user = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const file = (name, value) => {
    const path = join(directory, name); writeFileSync(path, value, { mode: 0o600, flag: 'wx' }); return path;
  };
  const serviceKeyFile = file('operations-private.pem', service.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const deniedServiceKeyFile = file('ungranted-private.pem', deniedService.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = process.env.REHEARSAL_AUTH_DATABASE_URL;
  process.env.AUTH_OPERATIONS_SERVICE_ISSUER = identity;
  process.env.AUTH_ACCESS_TOKEN_ISSUER = authAudience;
  process.env.AUTH_ACCESS_SIGNING_KID = 'rehearsal-user';
  process.env.AUTH_ACCESS_PRIVATE_KEY_FILE = file('user-private.pem', user.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  process.env.AUTH_ACCESS_PUBLIC_KEY_FILE = file('user-public.pem', user.publicKey.export({ format: 'pem', type: 'spki' }));
  process.env.AUTH_ASSERTION_KEYS_FILE = file('trust.json', JSON.stringify([{
    issuer: identity, subject: identity, audience: authAudience,
    keys: [{ kid: 'operations-rehearsal', pem: service.publicKey.export({ format: 'pem', type: 'spki' }) }],
  }, {
    issuer: deniedIssuer, subject: deniedIssuer, audience: authAudience,
    keys: [{ kid: 'operations-rehearsal', pem: deniedService.publicKey.export({ format: 'pem', type: 'spki' }) }],
  }]));
  const { AppModule } = authRequire('./dist/app.module.js');
  const { configureHttp } = authRequire('./dist/configure-http.js');
  const { DatabaseService } = authRequire('./dist/database.service.js');
  const { AccessSigningKeyService } = authRequire('./dist/access-tokens/access-signing-key.service.js');
  const { MarketplaceSessionService } = authRequire('./dist/sessions/marketplace-session.service.js');
  const { Contracts } = contractRequire('./dist/contracts.js');
  const { createContractApp } = contractRequire('./dist/runtime.js');
  const { createReviewedContractComposition } = contractRequire('./dist/reviewed-runtime-composition.js');
  database = new DatabaseService();
  // Fresh disposable rehearsal database only; no live control state is changed.
  const hour = BigInt(Math.floor(Date.now() / 3_600_000));
  await database.client.authAdmissionControl.create({ data: {
    id: 'admission', epoch: randomUUID(), enabled: true, activeHour: hour, closedThroughHour: hour - 1n,
  } });
  const worker = randomUUID(), publisher = randomUUID(), missing = randomUUID();
  await database.client.account.create({ data: {
    id: worker, email: worker + '@example.invalid', emailNormalized: worker + '@example.invalid',
    passwordHash: 'SYNTHETIC_NOT_A_PASSWORD_HASH', status: 'ACTIVE', emailVerifiedAt: new Date(),
  } });
  await database.client.account.create({data:{id:publisher,email:publisher+'@example.invalid',emailNormalized:publisher+'@example.invalid',passwordHash:'SYNTHETIC_NOT_A_PASSWORD_HASH',status:'ACTIVE',emailVerifiedAt:new Date()}});
  const authenticatedAt = new Date(Date.now() - 1000);
  const session = await new MarketplaceSessionService(database).createForAccount(worker, authenticatedAt, 1, 1);
  const publisherSession = await new MarketplaceSessionService(database).createForAccount(publisher,authenticatedAt,1,1);
  contractAdmin = new Pool({ connectionString: process.env.REHEARSAL_CONTRACT_DATABASE_URL });
  contractAdmin.on('error', () => {});
  await contractRequire('./dist/migrations.js').applyMigrations({connectionString:process.env.REHEARSAL_CONTRACT_DATABASE_URL,max:5,connectionTimeoutMillis:2000});
  const offerIds = [randomUUID(), randomUUID()];
  const fixtureProof = Symbol('fixture acceptance');
  const contracts = new Contracts(contractAdmin, {
    async resolveAcceptedOffer(id) {
      assert.ok(offerIds.includes(id));
      return { id, jobId: randomUUID(), applicationId: randomUUID(), publisherId: publisher, workerId: worker,
        state: 'ACCEPTED', currency: 'LKR', grossMinor: '100000', terms: 'Synthetic rehearsal terms',
        acceptedAt: new Date().toISOString(), jobRevision: 1, applicationRevision: 1, revision: 1 };
    },
  }, { async requireOperation(proof, operation, id) {
    assert.equal(proof, fixtureProof); assert.equal(operation, 'RECORD_ACCEPTANCE'); assert.ok(offerIds.includes(id));
  } });
  const accepted = await contracts.recordAcceptedOffer(fixtureProof, offerIds[0]);
  const denied = await contracts.recordAcceptedOffer(fixtureProof, offerIds[1]);
  const whitelist = new Set([accepted.assignmentId, missing]);
  async function startAuth() {
    authApp = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    configureHttp(authApp); await authApp.listen(authPort, '127.0.0.1');
    authPort = authApp.getHttpServer().address().port;
  }
  async function startContract() {
    // Actual PR #319 native composition. Resource policy remains an explicit owned fixture.
    const composition = createReviewedContractComposition('REVIEWED_NON_PRODUCTION', {
      issuer: identity, subject: identity, audience: contractAudience,
      keys: new Map([['operations-rehearsal', service.publicKey]]),
    }, {
      assertCurrent() { assert.equal(process.env.NODE_ENV, 'test'); },
      assertReadAssignment(id) { if (!whitelist.has(id)) throw new (contractRequire('@nestjs/common').ForbiddenException)({ code: 'SERVICE_ACCESS_DENIED' }); },
    });
    contractApp = await createContractApp({database:{connectionString:process.env.REHEARSAL_CONTRACT_DATABASE_URL,max:5,connectionTimeoutMillis:2000,query_timeout:5000,statement_timeout:4000},port:contractPort,host:'127.0.0.1',businessProfile:'REVIEWED_NON_PRODUCTION'},composition);
    await contractApp.listen(contractPort, '127.0.0.1'); contractPort = contractApp.getHttpServer().address().port;
  }
  await startAuth(); await startContract();
  const accessToken = authApp.get(AccessSigningKeyService).sign({ issuer: authAudience,
    accountId: worker, sessionId: session.sessionId, sessionExpiresAt: session.sessionExpiresAt, authenticatedAt }).accessToken;
  const publisherAccessToken = authApp.get(AccessSigningKeyService).sign({issuer:authAudience,accountId:publisher,sessionId:publisherSession.sessionId,sessionExpiresAt:publisherSession.sessionExpiresAt,authenticatedAt}).accessToken;
  const controlToken = randomBytes(32).toString('hex');
  control = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('Content-Type', 'application/json');
    if (request.method !== 'POST' || request.headers.authorization !== 'Bearer ' + controlToken) {
      response.writeHead(403).end('{}'); return;
    }
    try {
      if (request.url === '/restart') {
        await authApp.close(); await contractApp.close();
        await startAuth(); await startContract();
      } else if (request.url === '/deny-read') {
        whitelist.delete(accepted.assignmentId);
      } else if (request.url === '/allow-read') {
        whitelist.add(accepted.assignmentId);
      } else if (request.url === '/revoke') {
        await database.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: new Date() } });
      } else if (request.url === '/verify-storage') {
        assert.ok(await database.client.serviceAssertionReplay.count({ where: { issuer: identity } }) >= 3);
        assert.ok((await contractAdmin.query('SELECT count(*)::int AS n FROM contract_service_assertion_replay WHERE issuer = $1', [identity])).rows[0].n >= 3);
      } else { response.writeHead(404).end('{}'); return; }
      response.writeHead(200).end('{"ok":true}');
    } catch { response.writeHead(500).end('{}'); }
  });
  await new Promise(resolveListen => control.listen(0, '127.0.0.1', resolveListen));
  file('fixture.json', JSON.stringify({
    purpose: 'isolated-operations-authority-rehearsal-v1',
    configuration: {
      OPERATIONS_AUTH_SESSION_CHECK_URL: 'http://127.0.0.1:' + authPort + '/internal/v1/auth/session/check',
      OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL: 'http://127.0.0.1:' + contractPort + '/internal/v1/contracts/assignments/',
      OPERATIONS_SERVICE_ASSERTION_ISSUER: identity, OPERATIONS_SERVICE_ASSERTION_SUBJECT: identity,
      OPERATIONS_SERVICE_ASSERTION_AUDIENCE: authAudience, OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE: contractAudience,
      OPERATIONS_SERVICE_ASSERTION_KEY_ID: 'operations-rehearsal', OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE: serviceKeyFile,
    },
    accessToken, publisherAccessToken, worker, publisher, sessionId: session.sessionId, assignmentId: accepted.assignmentId,
    deniedIssuer, deniedServiceKeyFile,
    contractId: accepted.contractId, deniedAssignmentId: denied.assignmentId, missingAssignmentId: missing,
    controlUrl: 'http://127.0.0.1:' + control.address().port, controlToken,
  }));
  process.send?.({ status: 'ready' });
}
process.on('message', message => {
  if (message?.command === 'stop') close().then(() => process.exit(0)).catch(() => process.exit(1));
});
process.on('disconnect', () => close().finally(() => process.exit(1)));
main().catch(async () => { process.send?.({ status: 'failed' }); await close().catch(() => {}); process.exit(1); });
