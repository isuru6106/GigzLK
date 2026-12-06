// Run after build and migrations, against an isolated test database only.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { sessionControlFixture } = require('./session-control-fixture.cjs');
const {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} = require('node:crypto');
const {
  mkdtempSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Client } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module.js');
const { configureHttp } = require('../dist/configure-http.js');
const { DatabaseService } = require('../dist/database.service.js');
const {
  AccessSigningKeyService,
} = require('../dist/access-tokens/access-signing-key.service.js');
const {
  MarketplaceSessionService,
} = require('../dist/sessions/marketplace-session.service.js');

const operations = 'urn:gigzlk:local:service:operations';
const auth = 'urn:gigzlk:local:auth';
const runId = randomUUID();
const deniedIssuer = 'urn:gigzlk:test:denied:' + runId;
const accountId = randomUUID();
const assertionIds = new Set();
const files = [];
let directory;
let database;
let releaseControl;
let app;
let endpoint;
let stage = 'initialization';
const envNames = [
  'AUTH_OPERATIONS_SERVICE_ISSUER',
  'AUTH_MARKETPLACE_SERVICE_ISSUER',
  'AUTH_MARKETPLACE_BFF_ISSUER',
  'AUTH_ADMIN_BFF_ISSUER',
  'AUTH_ASSERTION_KEYS_FILE',
  'AUTH_ACCESS_SIGNING_KID',
  'AUTH_ACCESS_PRIVATE_KEY_FILE',
  'AUTH_ACCESS_PUBLIC_KEY_FILE',
  'AUTH_ACCESS_TOKEN_ISSUER',
];
const previous = new Map(envNames.map((name) => [name, process.env[name]]));
const serviceKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const deniedKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const userKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });

function signed(header, claims, privateKey) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = encode(header) + '.' + encode(claims);
  return (
    input +
    '.' +
    sign('sha256', Buffer.from(input), privateKey).toString('base64url')
  );
}

function assertion(changes = {}) {
  const now = Math.floor(Date.now() / 1000);
  const jti = randomBytes(16).toString('hex');
  assertionIds.add(jti);
  return signed(
    {
      alg: 'RS256',
      typ: 'gigzlk-service-assertion+jwt',
      kid: 'operations-test',
    },
    {
      iss: operations,
      sub: operations,
      aud: auth,
      iat: now,
      exp: now + 30,
      jti,
      ...changes,
    },
    changes.iss === deniedIssuer
      ? deniedKeys.privateKey
      : serviceKeys.privateKey,
  );
}

function keyFile(name, content) {
  const target = join(directory, name);
  // Track before writing so a partial write can still be cleaned up.
  files.push(target);
  writeFileSync(target, content, { mode: 0o600, flag: 'wx' });
  return target;
}

async function start() {
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  endpoint = (await app.getUrl()) + '/internal/v1/auth/session/check';
}

async function check(serviceToken, accessToken) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + serviceToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ accessToken }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, body: await response.json() };
}

function outcome(result, status, code) {
  assert.equal(result.status, status);
  if (code) assert.equal(result.body.code, code);
}

async function replayCount() {
  return database.client.serviceAssertionReplay.count({
    where: {
      issuer: { in: [operations, deniedIssuer] },
      jti: { in: [...assertionIds] },
    },
  });
}

async function withStorageLock(table, operation) {
  // Allowlisted identifiers only. The safety guard restricts this entire script
  // to disposable databases; never run alongside another test/worker there.
  assert.ok(['AuthSession', 'ServiceAssertionReplay'].includes(table));
  const locker = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 2000,
    statement_timeout: 3000,
  });
  try {
    await locker.connect();
    await locker.query('BEGIN');
    await locker.query('LOCK TABLE "' + table + '" IN ACCESS EXCLUSIVE MODE');
    await operation();
  } finally {
    try {
      await locker.query('ROLLBACK');
    } finally {
      await locker.end();
    }
  }
}

async function main() {
  try {
    const url = new URL(process.env.DATABASE_URL);
    assert.ok(
      ['/gigzlk_auth_operations_test', '/gigzlk_auth_ci', '/gigzlk_auth_refresh_review'].includes(
        url.pathname,
      ),
      'Use a dedicated migrated test database',
    );
    directory = mkdtempSync(join(tmpdir(), 'gigzlk-operations-http-'));
    for (const name of envNames) delete process.env[name];
    process.env.AUTH_OPERATIONS_SERVICE_ISSUER = operations;
    process.env.AUTH_ACCESS_TOKEN_ISSUER = auth;
    process.env.AUTH_ACCESS_SIGNING_KID = 'operations-user-test';
    process.env.AUTH_ACCESS_PRIVATE_KEY_FILE = keyFile(
      'user-private.pem',
      userKeys.privateKey.export({ format: 'pem', type: 'pkcs8' }),
    );
    process.env.AUTH_ACCESS_PUBLIC_KEY_FILE = keyFile(
      'user-public.pem',
      userKeys.publicKey.export({ format: 'pem', type: 'spki' }),
    );
    process.env.AUTH_ASSERTION_KEYS_FILE = keyFile(
      'assertion-keys.json',
      JSON.stringify(
        [operations, deniedIssuer].map((issuer) => ({
          issuer,
          subject: issuer,
          audience: auth,
          keys: [
            {
              kid: 'operations-test',
              pem: (issuer === operations
                ? serviceKeys
                : deniedKeys
              ).publicKey.export({ format: 'pem', type: 'spki' }),
            },
          ],
        })),
      ),
    );

    database = new DatabaseService();
    releaseControl = await sessionControlFixture(database);
    await database.client.account.create({
      data: {
        id: accountId,
        email: `operations-${runId}@example.invalid`,
        emailNormalized: `operations-${runId}@example.invalid`,
        passwordHash: 'TEST_ONLY_NOT_A_PASSWORD_HASH',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    const authenticatedAt = new Date(Date.now() - 1000);
    const session = await new MarketplaceSessionService(
      database,
    ).createForAccount(accountId, authenticatedAt, 1, 1);
    await start();
    const accessToken = app.get(AccessSigningKeyService).sign({
      issuer: auth,
      accountId,
      sessionId: session.sessionId,
      sessionExpiresAt: session.sessionExpiresAt,
      authenticatedAt,
    }).accessToken;
    const userToken = (changes) => {
      const claims = JSON.parse(
        Buffer.from(accessToken.split('.')[1], 'base64url'),
      );
      return signed(
        { alg: 'RS256', typ: 'at+jwt', kid: 'operations-user-test' },
        { ...claims, ...changes },
        userKeys.privateKey,
      );
    };

    stage = 'active session and real key loading';
    const active = await check(assertion(), accessToken);
    outcome(active, 200);
    assert.deepEqual(active.body, {
      status: 'ACTIVE',
      accountId,
      sessionId: session.sessionId,
      sessionExpiresAt: session.sessionExpiresAt.toISOString(),
      audience: 'marketplace',
      authenticationMethods: ['PASSWORD'],
    });
    console.log(
      'PASS: real HTTP, loaded keys and PostgreSQL return the exact active session context.',
    );

    stage = 'concurrent replay and application recreation';
    const proof = assertion();
    const beforeReplay = await replayCount();
    const concurrent = await Promise.all([
      check(proof, accessToken),
      check(proof, accessToken),
    ]);
    assert.deepEqual(
      concurrent.map((result) => result.status).sort(),
      [200, 401],
    );
    outcome(
      concurrent.find((result) => result.status === 401),
      401,
      'SERVICE_AUTH_INVALID',
    );
    assert.equal(await replayCount(), beforeReplay + 1);
    await app.close();
    app = undefined;
    await start();
    outcome(await check(proof, accessToken), 401, 'SERVICE_AUTH_INVALID');
    outcome(await check(assertion(), accessToken), 200);
    console.log(
      'PASS: one concurrent assertion succeeds; replay survives application recreation; fresh retry succeeds.',
    );

    stage = 'service identity, permission and audience separation';
    const beforeDenied = await replayCount();
    for (const changes of [
      { aud: 'marketplace' },
      { aud: 'urn:gigzlk:local:contract' },
      { sub: 'wrong' },
      { iss: 'unregistered' },
      { exp: 0 },
    ]) {
      outcome(
        await check(assertion(changes), accessToken),
        401,
        'SERVICE_AUTH_INVALID',
      );
    }
    outcome(
      await check(assertion().replace(/\.[^.]+$/, '.AAAA'), accessToken),
      401,
      'SERVICE_AUTH_INVALID',
    );
    outcome(
      await check(
        assertion({ iss: deniedIssuer, sub: deniedIssuer }),
        accessToken,
      ),
      403,
      'SERVICE_ACCESS_DENIED',
    );
    assert.equal(await replayCount(), beforeDenied);
    outcome(
      await check(assertion(), userToken({ aud: auth })),
      401,
      'SESSION_INVALID',
    );
    console.log(
      'PASS: invalid service proof, denied service permission and invalid user audience remain distinct.',
    );

    stage = 'expired user proof and account/session binding';
    const now = Math.floor(Date.now() / 1000);
    for (const changes of [
      { iat: now - 60, exp: now - 1 },
      { sub: randomUUID() },
      { sid: randomUUID() },
      { auth_time: Math.floor(authenticatedAt.getTime() / 1000) - 1 },
    ]) {
      outcome(
        await check(assertion(), userToken(changes)),
        401,
        'SESSION_INVALID',
      );
    }
    console.log(
      'PASS: expired user proof and mismatched account, session or authentication time are rejected.',
    );

    stage = 'persisted expiry, revocation and account eligibility';
    const sessionWhere = { id: session.sessionId };
    await database.client.authSession.update({
      where: sessionWhere,
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    outcome(await check(assertion(), accessToken), 401, 'SESSION_INVALID');
    await database.client.authSession.update({
      where: sessionWhere,
      data: { expiresAt: session.sessionExpiresAt, revokedAt: new Date() },
    });
    outcome(await check(assertion(), accessToken), 401, 'SESSION_INVALID');
    await database.client.authSession.update({
      where: sessionWhere,
      data: { revokedAt: null },
    });
    await database.client.account.update({
      where: { id: accountId },
      data: { status: 'DISABLED' },
    });
    outcome(await check(assertion(), accessToken), 401, 'SESSION_INVALID');
    await database.client.account.update({
      where: { id: accountId },
      data: { status: 'ACTIVE', emailVerifiedAt: null },
    });
    outcome(await check(assertion(), accessToken), 401, 'SESSION_INVALID');
    await database.client.account.update({
      where: { id: accountId },
      data: { emailVerifiedAt: new Date() },
    });
    outcome(await check(assertion(), accessToken), 200);
    console.log(
      'PASS: real database expiry, revocation, disabled and unverified account state prevent session use.',
    );

    stage = 'simulated session storage unavailability';
    const blockedSessionProof = assertion();
    await withStorageLock('AuthSession', async () => {
      outcome(
        await check(blockedSessionProof, accessToken),
        503,
        'AUTH_UNAVAILABLE',
      );
    });
    outcome(
      await check(blockedSessionProof, accessToken),
      401,
      'SERVICE_AUTH_INVALID',
    );
    outcome(await check(assertion(), accessToken), 200);
    console.log(
      'PASS: simulated session-table timeout returns unavailable; consumed proof cannot be reused; fresh recovery succeeds.',
    );

    stage = 'simulated replay storage unavailability';
    const beforeOutage = await replayCount();
    await withStorageLock('ServiceAssertionReplay', async () => {
      outcome(await check(assertion(), accessToken), 503, 'AUTH_UNAVAILABLE');
    });
    assert.equal(await replayCount(), beforeOutage);
    outcome(await check(assertion(), accessToken), 200);
    console.log(
      'PASS: simulated replay-table timeout fails closed without recording admission; fresh recovery succeeds.',
    );
  } finally {
    // Only this run's random account and assertion IDs are removed. No table
    // truncation, database reset or recursive filesystem deletion is performed.
    try {
      if (app) await app.close();
    } finally {
      try {
        if (database) {
          try {
            await database.client.account.deleteMany({
              where: { id: accountId },
            });
            await database.client.serviceAssertionReplay.deleteMany({
              where: {
                issuer: { in: [operations, deniedIssuer] },
                jti: { in: [...assertionIds] },
              },
            });
            assert.equal(
              await database.client.authSession.count({ where: { accountId } }),
              0,
            );
            assert.equal(await replayCount(), 0);
          } finally {
            try { if (releaseControl) await releaseControl(); }
            finally { await database.onModuleDestroy(); }
          }
        }
      } finally {
        for (const name of envNames) {
          if (previous.get(name) === undefined) delete process.env[name];
          else process.env[name] = previous.get(name);
        }
        for (const file of files) {
          try {
            unlinkSync(file);
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        if (directory) rmdirSync(directory);
      }
    }
  }
  console.log("PASS: temporary keys and this run's database fixtures removed.");
}

main().catch(() => {
  console.error(
    'FAIL: Operations HTTP check or cleanup failed during ' +
      stage +
      '; details withheld.',
  );
  process.exitCode = 1;
});
