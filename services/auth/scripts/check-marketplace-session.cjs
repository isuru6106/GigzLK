const assert = require('node:assert/strict');
const { sessionControlFixture } = require('./session-control-fixture.cjs');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Client } = require('pg');
const { DatabaseService } = require('../dist/database.service.js');
const {
  MarketplaceSessionService,
} = require('../dist/sessions/marketplace-session.service.js');

const {
  MarketplaceSessionStateService,
} = require('../dist/sessions/marketplace-session-state.service.js');

const database = new DatabaseService();
const stateService = new MarketplaceSessionStateService(database);
const service = new MarketplaceSessionService(database);

const accountId = randomUUID();
const email = `session-check-${accountId}@example.invalid`;
const lifetimeMs = 7 * 24 * 60 * 60 * 1000;
let credentialVersion = 1;
let releaseControl;

async function expectRejected(authenticatedAt, version = credentialVersion) {
  await assert.rejects(
    () => service.createForAccount(accountId, authenticatedAt, version, 1),
    (error) => {
      assert.equal(error.getStatus(), 401);
      assert.equal(error.getResponse().code, 'INVALID_CREDENTIALS');
      return true;
    },
  );
}

async function expectUnavailable(authenticatedAt) {
  await assert.rejects(
    () =>
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion, 1,
      ),
    (error) => {
      assert.equal(error.getStatus(), 503);
      assert.equal(error.getResponse().code, 'AUTH_UNAVAILABLE');
      return true;
    },
  );
}

async function sessionCount() {
  return database.client.authSession.count({
    where: { accountId },
  });
}

async function checkConcurrentPasswordChange(authenticatedAt) {
  const writer = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 2000,
    statement_timeout: 2000,
  });

  let connected = false;
  let transactionOpen = false;
  let pending;

  try {
    await writer.connect();
    connected = true;

    await writer.query('BEGIN');
    transactionOpen = true;

    // UPDATE holds the account row lock until commit.
    await writer.query(
      `UPDATE "Account"
       SET "passwordHash" = $1,
           "credentialVersion" = "credentialVersion" + 1
       WHERE "id" = $2::uuid`,
      ['TEST_ONLY_CHANGED_PASSWORD_HASH', accountId],
    );

    const pidResult = await writer.query('SELECT pg_backend_pid() AS pid');
    const writerPid = pidResult.rows[0].pid;
    const previousCount = await sessionCount();

    // Attach rejection handling immediately.
    pending = service
      .createForAccount(accountId, authenticatedAt, credentialVersion, 1)
      .then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error }),
      );

    // Observe the actual database lock wait rather than assuming a delay
    // means the session operation reached SELECT ... FOR UPDATE.
    const waitDeadline = Date.now() + 1500;
    let observedWait = false;

    while (Date.now() < waitDeadline) {
      const rows = await database.client.$queryRaw`
        SELECT EXISTS (
          SELECT 1
          FROM pg_stat_activity
          WHERE ${writerPid}::integer = ANY(pg_blocking_pids(pid))
        ) AS waiting
      `;

      if (rows[0].waiting) {
        observedWait = true;
        break;
      }

      await delay(10);
    }

    assert.equal(
      observedWait,
      true,
      'Session creation did not reach the expected account lock wait.',
    );

    await writer.query('COMMIT');
    transactionOpen = false;
    credentialVersion += 1;

    const outcome = await pending;

    assert.equal(outcome.ok, false);
    assert.equal(outcome.error.getStatus(), 401);
    assert.equal(
      outcome.error.getResponse().code,
      'INVALID_CREDENTIALS',
    );
    assert.equal(await sessionCount(), previousCount);

    const account = await database.client.account.findUniqueOrThrow({
      where: { id: accountId },
      select: { credentialVersion: true },
    });

    assert.equal(account.credentialVersion, credentialVersion);

    console.log(
      'PASS: session creation waits for a concurrent password update and rejects the stale version.',
    );
  } finally {
    try {
      if (transactionOpen) {
        await writer.query('ROLLBACK');
      }
    } finally {
      try {
        if (pending) {
          await pending;
        }
      } finally {
        if (connected) {
          await writer.end();
        }
      }
    }
  }
}

async function main() {
  try {
    releaseControl = await sessionControlFixture(database);
    const account = await database.client.account.create({
      data: {
        id: accountId,
        email,
        emailNormalized: email,
        // Synthetic fixture; never used for password authentication.
        passwordHash: 'TEST_ONLY_NOT_A_PASSWORD_HASH',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
      select: { credentialVersion: true },
    });

    assert.equal(account.credentialVersion, 1);

    const authenticatedAt = new Date(Date.now() - 60_000);
    const before = Date.now();

    const result = await service.createForAccount(
      accountId,
      authenticatedAt,
      credentialVersion, 1,
    );

    const after = Date.now();

    const stored = await database.client.authSession.findUniqueOrThrow({
      where: { id: result.sessionId },
    });

    assert.equal(result.audience, 'marketplace');
    assert.equal(stored.accountId, accountId);
    assert.equal(stored.audience, 'MARKETPLACE');
    assert.equal(stored.revokedAt, null);
    assert.ok(stored.authenticatedAt instanceof Date);

    assert.equal(
      stored.authenticatedAt.getTime(),
      authenticatedAt.getTime(),
    );
    assert.equal(
      stored.expiresAt.getTime(),
      authenticatedAt.getTime() + lifetimeMs,
    );
    assert.equal(
      result.sessionExpiresAt.getTime(),
      stored.expiresAt.getTime(),
    );
    assert.ok(stored.createdAt.getTime() >= before);
    assert.ok(stored.createdAt.getTime() <= after);
    assert.equal(await sessionCount(), 1);

    console.log(
      'PASS: default credential version and authentication deadline persisted correctly.',
    );

    const nowSeconds = Math.floor(Date.now() / 1000);
    const proof = {
      sub: accountId,
      sid: stored.id,
      aud: 'marketplace',
      iat: nowSeconds,
      exp: nowSeconds + 300,
      auth_time: Math.floor(authenticatedAt.getTime() / 1000),
    };
    const expectInvalid = (claims) => assert.rejects(
      () => stateService.checkVerifiedClaims(claims),
      (error) => error.getStatus() === 401 && error.getResponse().code === 'SESSION_INVALID',
    );
    assert.deepEqual(await stateService.checkVerifiedClaims(proof), {
      status: 'ACTIVE',
      accountId,
      sessionId: stored.id,
      sessionExpiresAt: stored.expiresAt,
      audience: 'marketplace',
      authenticationMethods: ['PASSWORD'],
    });
    await expectInvalid({ ...proof, sub: randomUUID() });
    await expectInvalid({ ...proof, sid: randomUUID() });
    await expectInvalid({ ...proof, aud: 'admin' });
    await expectInvalid({ ...proof, auth_time: proof.auth_time - 1 });
    await expectInvalid({ ...proof, iat: nowSeconds - 1, exp: nowSeconds });
    await expectInvalid({ ...proof, iat: nowSeconds + 20 });

    await database.client.authSession.update({
      where: { id: stored.id },
      data: { expiresAt: new Date((nowSeconds + 60) * 1000) },
    });
    await expectInvalid(proof);
    await database.client.authSession.update({
      where: { id: stored.id },
      data: { expiresAt: new Date((nowSeconds - 1) * 1000) },
    });
    await expectInvalid(proof);
    await database.client.authSession.update({
      where: { id: stored.id },
      data: { expiresAt: stored.expiresAt, revokedAt: new Date() },
    });
    await expectInvalid(proof);
    await database.client.authSession.update({
      where: { id: stored.id },
      data: { revokedAt: null },
    });

    const unavailableState = new MarketplaceSessionStateService({
      client: { $queryRaw() { throw new Error('TEST_ONLY_STORE_FAILURE'); } },
    });
    await assert.rejects(
      () => unavailableState.checkVerifiedClaims(proof),
      (error) => error.getStatus() === 503 && error.getResponse().code === 'AUTH_UNAVAILABLE',
    );
    console.log('PASS: current state checks ownership, revocation, expiry and database availability.');

    await expectUnavailable(new Date(NaN));
    await expectUnavailable(new Date(Date.now() + 60_000));
    await expectUnavailable(new Date(Date.now() - lifetimeMs - 60_000));

    assert.equal(await sessionCount(), 1);

    console.log(
      'PASS: invalid, future and expired authentication times create no sessions.',
    );

    await checkConcurrentPasswordChange(authenticatedAt);

    // The now-stale version must remain rejected after the update committed.
    await expectRejected(authenticatedAt, credentialVersion - 1);
    assert.equal(await sessionCount(), 1);

    // A current version can create a session.
    await service.createForAccount(
      accountId,
      authenticatedAt,
      credentialVersion, 1,
    );
    assert.equal(await sessionCount(), 2);

    console.log(
      'PASS: stale versions stay rejected and the current version is accepted.',
    );

    await database.client.account.update({
      where: { id: accountId },
      data: { status: 'DISABLED' },
    });

    await expectRejected(authenticatedAt);
    assert.equal(await sessionCount(), 2);

    await expectInvalid(proof);
    console.log('PASS: disabled account cannot create or use a session.');

    await database.client.account.update({
      where: { id: accountId },
      data: {
        status: 'ACTIVE',
        emailVerifiedAt: null,
      },
    });

    await expectRejected(authenticatedAt);
    assert.equal(await sessionCount(), 2);

    await expectInvalid(proof);
    console.log('PASS: unverified account cannot create or use a session.');
  } finally {
    try {
      // Only delete the fixture created by this run.
      await database.client.account.deleteMany({
        where: { id: accountId },
      });

      assert.equal(await sessionCount(), 0);

      console.log('PASS: temporary account and sessions removed.');
    } finally {
      try { if (releaseControl) await releaseControl(); }
      finally { await database.onModuleDestroy(); }
    }
  }
}

main().catch(() => {
  console.error('FAIL: session check or cleanup failed; details withheld.');
  process.exitCode = 1;
});
