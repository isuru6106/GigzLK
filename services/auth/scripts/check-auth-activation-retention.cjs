const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { DatabaseService } = require('../dist/database.service.js');
const {
  AuthActivationRetentionService,
  AuthRetentionReleaseAuthority,
} = require('../dist/sessions/auth-activation-retention.service.js');
const {
  AuthActivationCleanupService,
} = require('../dist/sessions/auth-activation-cleanup.service.js');

const database = new DatabaseService();
const cleanup = new AuthActivationCleanupService(database);

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const epoch = randomUUID();
const previousEpoch = randomUUID();
const accountId = randomUUID();
const namespaceIds = [];
const callerIssuer = `urn:gigzlk:test:retention:${randomUUID()}`;

let ownsControl = false;
let now;
let createdAt;

async function createNamespace(closedAt, namespaceEpoch = epoch) {
  const id = randomUUID();
  namespaceIds.push(id);

  await database.client.authAdmissionNamespace.create({
    data: {
      id,
      epoch: namespaceEpoch,
      hour:
        BigInt(Math.floor(closedAt.getTime() / HOUR_MS)) - 1n,
      openedAt: new Date(closedAt.getTime() - HOUR_MS),
      closedAt,
    },
  });

  return id;
}

async function createFixture(namespaceId, options = {}) {
  const expiry =
    options.sessionExpiresAt ??
    new Date(now.getTime() - 2 * DAY_MS);

  const activationId = randomBytes(32).toString('hex');
  const sessionId = randomUUID();
  const releaseId = randomBytes(32).toString('hex');

  const reservation =
    await database.client.authAdmissionReservation.create({
      data: {
        namespaceId,
        attemptComponent: randomUUID(),
        callerIssuer,
        audience: 'MARKETPLACE',
        operation: '/internal/v1/auth/login',
        contextBinding: randomUUID(),
        authorizationHash: randomBytes(32).toString('hex'),
        state: 'CANCELLED',
        createdAt,
        consumedAt: createdAt,
        cancelledAt: new Date(createdAt.getTime() + 120_000),
        authorizationExpiresAt: new Date(
          createdAt.getTime() + 5 * 60_000,
        ),
        issuanceExpiresAt: new Date(
          createdAt.getTime() + 5 * 60_000,
        ),
        recoveryExpiresAt: new Date(
          createdAt.getTime() + DAY_MS,
        ),
        reconciliationPending: options.pending ?? false,
        activationId,
        activationAcknowledgedAt: new Date(
          createdAt.getTime() + 60_000,
        ),
        activationSessionId: sessionId,
        activationSessionExpiresAt: expiry,
        activationConfirmationUntil: new Date(
          expiry.getTime() + DAY_MS,
        ),
      },
    });

  const attempt = await database.client.authLoginAttempt.create({
    data: {
      reservationId: reservation.id,
      callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: reservation.contextBinding,
      state: 'CANCELLED',
      admittedAt: createdAt,
      issuanceExpiresAt: reservation.issuanceExpiresAt,
      recoveryExpiresAt: reservation.recoveryExpiresAt,
      cancelledAt: reservation.cancelledAt,
    },
  });

  if (options.withSession) {
    await database.client.authSession.create({
      data: {
        id: sessionId,
        accountId,
        audience: 'MARKETPLACE',
        loginAttemptId: attempt.id,
        authenticatedAt: createdAt,
        createdAt,
        expiresAt: expiry,
        revokedAt: reservation.cancelledAt,
      },
    });
  }

  return {
    reservation,
    attempt,
    sessionId,
    input: {
      callerIssuer,
      namespaceId,
      attemptComponent: reservation.attemptComponent,
      activationId,
      sessionId,
      releaseId,
    },
  };
}

async function exists(fixture) {
  return (
    (await database.client.authAdmissionReservation.findUnique({
      where: { id: fixture.reservation.id },
    })) !== null
  );
}

async function concurrent(operations) {
  const results = await Promise.allSettled(
    operations.map((operation) =>
      Promise.resolve().then(operation),
    ),
  );

  const failure = results.find(
    (result) => result.status === 'rejected',
  );

  if (failure) {
    throw failure.reason;
  }

  return results.map((result) => result.value);
}

async function main() {
  try {
    assert.equal(
      await database.client.authAdmissionControl.findUnique({
        where: { id: 'admission' },
      }),
      null,
      'An admission control record already exists.',
    );

    const clocks = await database.client.$queryRaw`
      SELECT clock_timestamp() AS "now"
    `;
    now = clocks[0]?.now;

    assert.ok(now instanceof Date);
    assert.ok(Number.isFinite(now.getTime()));

    createdAt = new Date(now.getTime() - 10 * DAY_MS);

    const hour = BigInt(Math.floor(now.getTime() / HOUR_MS));

    await database.client.authAdmissionControl.create({
      data: {
        id: 'admission',
        epoch,
        enabled: true,
        activeHour: hour,
        closedThroughHour: hour - 1n,
      },
    });
    ownsControl = true;

    await database.client.account.create({
      data: {
        id: accountId,
        email: `retention-${accountId}@example.invalid`,
        emailNormalized: `retention-${accountId}@example.invalid`,
        passwordHash: 'TEST_ONLY_NOT_A_PASSWORD_HASH',
        status: 'ACTIVE',
        emailVerifiedAt: createdAt,
      },
    });

    const oldNamespace = await createNamespace(
      new Date(now.getTime() - 72 * HOUR_MS),
    );
    const recentNamespace = await createNamespace(
      new Date(now.getTime() - 47 * HOUR_MS),
    );

    const previousEpochNamespace = await createNamespace(
      new Date(now.getTime() - 72 * HOUR_MS),
      previousEpoch,
    );
    const previousEpochFixture = await createFixture(previousEpochNamespace);
    // Model committed release metadata left over from an earlier epoch.
    await database.client.authAdmissionReservation.update({
      where: { id: previousEpochFixture.reservation.id },
      data: {
        retentionReleaseId: previousEpochFixture.input.releaseId,
        retentionReleasedAt: now,
      },
    });

    let previousEpochAuthorityCalls = 0;
    const previousEpochRetention = new AuthActivationRetentionService(database, {
      requireRelease() {
        previousEpochAuthorityCalls += 1;
        return Promise.resolve();
      },
    });
    await assert.rejects(
      () => previousEpochRetention.release(previousEpochFixture.input),
      (error) => error.getStatus() === 409,
    );
    assert.equal(previousEpochAuthorityCalls, 0);

    // Synthetic history fixtures intentionally model records
    // after session removal. They do not implement session retirement.
    const eligible = await createFixture(oldNamespace);
    const unreleased = await createFixture(oldNamespace);
    const pending = await createFixture(oldNamespace, {
      pending: true,
    });
    const recent = await createFixture(recentNamespace);
    const confirmationOpen = await createFixture(oldNamespace, {
      sessionExpiresAt: new Date(now.getTime() - HOUR_MS),
    });
    const associated = await createFixture(oldNamespace, {
      withSession: true,
    });

    const denied = new AuthActivationRetentionService(
      database,
      new AuthRetentionReleaseAuthority(),
    );

    await assert.rejects(
      () => denied.release(eligible.input),
      (error) => error.getStatus() === 503,
    );

    const beforeRelease =
      await database.client.authAdmissionReservation.findUniqueOrThrow({
        where: { id: eligible.reservation.id },
      });

    assert.equal(beforeRelease.retentionReleaseId, null);
    assert.equal(beforeRelease.retentionReleasedAt, null);

    console.log(
      'PASS: default authority denies release without changing retained metadata.',
    );

    // Labelled test double: accepts only exact fixture bindings.
    // This is not a live BFF, worker or outbox verification adapter.
    const permitted = new Map(
      [eligible, pending, recent, confirmationOpen, associated].map(
        (fixture) => [
          fixture.input.releaseId,
          JSON.stringify(fixture.input),
        ],
      ),
    );

    const syntheticAuthority = {
      requireRelease(binding) {
        assert.equal(
          JSON.stringify(binding),
          permitted.get(binding.releaseId),
        );
        return Promise.resolve();
      },
    };

    const retention = new AuthActivationRetentionService(
      database,
      syntheticAuthority,
    );

    for (const fixture of [pending, recent, confirmationOpen]) {
      await assert.rejects(
        () => retention.release(fixture.input),
        (error) => error.getStatus() === 409,
      );

      const stored =
        await database.client.authAdmissionReservation.findUniqueOrThrow({
          where: { id: fixture.reservation.id },
        });

      assert.equal(stored.retentionReleasedAt, null);
    }

    console.log(
      'PASS: pending reconciliation, namespace safety and confirmation windows prevent release.',
    );

    const releaseResults = await concurrent([
      () => retention.release(eligible.input),
      () => retention.release(eligible.input),
    ]);

    assert.equal(releaseResults[0].status, 'RELEASED');
    assert.equal(releaseResults[1].status, 'RELEASED');
    assert.equal(
      releaseResults[0].releasedAt.getTime(),
      releaseResults[1].releasedAt.getTime(),
    );

    const released =
      await database.client.authAdmissionReservation.findUniqueOrThrow({
        where: { id: eligible.reservation.id },
      });

    assert.equal(
      released.retentionReleaseId,
      eligible.input.releaseId,
    );
    assert.equal(
      released.retentionReleasedAt.getTime(),
      releaseResults[0].releasedAt.getTime(),
    );

    console.log(
      'PASS: concurrent identical releases preserve one release identity and timestamp.',
    );

    await assert.rejects(
      () => denied.release(eligible.input),
      (error) => error.getStatus() === 503,
    );

    // Permit the alternate request at the test authority so the service must
    // reject it against the already committed release identity.
    const replacement = {
      ...eligible.input,
      releaseId: randomBytes(32).toString('hex'),
    };
    permitted.set(replacement.releaseId, JSON.stringify(replacement));
    await assert.rejects(
      () => retention.release(replacement),
      (error) => error.getStatus() === 409,
    );

    const unchangedRelease = await retention.release(eligible.input);
    assert.equal(
      unchangedRelease.releasedAt.getTime(),
      released.retentionReleasedAt.getTime(),
    );
    console.log(
      'PASS: a committed release requires authority again and rejects a different release ID even with synthetic authority.',
    );


    const associatedRelease = await retention.release(associated.input);

    const failingDatabase = {
      client: {
        $transaction: (callback) =>
          database.client.$transaction(async (transaction) => {
            await callback(transaction);
            throw new Error('TEST_ONLY_FORCE_ROLLBACK');
          }),
      },
    };

    await assert.rejects(
      () =>
        new AuthActivationCleanupService(
          failingDatabase,
        ).runBatch(),
      (error) => error.getStatus() === 503,
    );

    assert.equal(await exists(eligible), true);
    assert.equal(
      await database.client.authLoginAttempt.count({
        where: { id: eligible.attempt.id },
      }),
      1,
    );

    console.log(
      'PASS: failed activation cleanup rolls back reservation and attempt deletions.',
    );

    const attachedDuringCleanup = {
      client: {
        $transaction: (callback) =>
          database.client.$transaction((transaction) =>
            callback({
              $queryRaw: transaction.$queryRaw.bind(transaction),
              authAdmissionControl: transaction.authAdmissionControl,
              authAdmissionNamespace: transaction.authAdmissionNamespace,
              authLoginAttempt: transaction.authLoginAttempt,
              $executeRaw: async (...query) => {
                await transaction.authSession.create({
                  data: {
                    id: eligible.sessionId,
                    accountId,
                    audience: 'MARKETPLACE',
                    authenticatedAt: createdAt,
                    createdAt,
                    expiresAt: eligible.reservation.activationSessionExpiresAt,
                    revokedAt: eligible.reservation.cancelledAt,
                  },
                });
                return transaction.$executeRaw(...query);
              },
            }),
          ),
      },
    };

    await assert.rejects(
      () => new AuthActivationCleanupService(attachedDuringCleanup).runBatch(),
      (error) => error.getStatus() === 503,
    );
    assert.equal(await exists(eligible), true);
    assert.equal(
      await database.client.authLoginAttempt.count({
        where: { id: eligible.attempt.id },
      }),
      1,
    );
    console.log(
      'PASS: cleanup rechecks the acknowledged session ID and rolls back when it appears after selection.',
    );

    const cleanupResults = await concurrent([
      () => cleanup.runBatch(),
      () => cleanup.runBatch(),
    ]);

    assert.equal(
      cleanupResults.reduce(
        (total, result) => total + result.deletedReservations,
        0,
      ),
      1,
    );
    assert.equal(
      cleanupResults.reduce(
        (total, result) => total + result.deletedAttempts,
        0,
      ),
      1,
    );

    assert.equal(await exists(eligible), false);

    for (const fixture of [
      unreleased,
      pending,
      recent,
      confirmationOpen,
      associated,
    ]) {
      assert.equal(await exists(fixture), true);
    }

    const preservedSession =
      await database.client.authSession.findUniqueOrThrow({
        where: { id: associated.sessionId },
      });

    assert.equal(
      preservedSession.loginAttemptId,
      associated.attempt.id,
    );

    assert.deepEqual(await cleanup.runBatch(), {
      deletedAttempts: 0,
      deletedReservations: 0,
    });

    console.log(
      'PASS: concurrent cleanup deletes released eligible history once and preserves protected records and sessions.',
    );

    await assert.rejects(
      () =>
        database.client.authLoginAttempt.delete({
          where: { id: associated.attempt.id },
        }),
      (error) => error.code === 'P2003',
    );
    assert.equal(await exists(associated), true);

    // Simulate a separately authorized retirement using only this fixture.
    await database.client.authSession.delete({
      where: { id: associated.sessionId, loginAttemptId: associated.attempt.id },
    });
    assert.equal(await exists(associated), true);
    assert.equal(
      await database.client.authLoginAttempt.count({
        where: { id: associated.attempt.id },
      }),
      1,
    );
    const replay = await retention.release(associated.input);
    assert.equal(
      replay.releasedAt.getTime(),
      associatedRelease.releasedAt.getTime(),
    );

    assert.deepEqual(await cleanup.runBatch(), {
      deletedAttempts: 1,
      deletedReservations: 1,
    });
    assert.equal(await exists(associated), false);
    assert.deepEqual(await cleanup.runBatch(), {
      deletedAttempts: 0,
      deletedReservations: 0,
    });
    console.log(
      'PASS: the session foreign key protects the attempt, and history is cleaned once after synthetic session removal.',
    );

    const previousEpochRelease =
      await database.client.authAdmissionReservation.findUniqueOrThrow({
        where: { id: previousEpochFixture.reservation.id },
      });
    assert.equal(
      previousEpochRelease.retentionReleaseId,
      previousEpochFixture.input.releaseId,
    );
    assert.equal(previousEpochRelease.retentionReleasedAt.getTime(), now.getTime());
    assert.equal(
      await database.client.authLoginAttempt.count({
        where: { id: previousEpochFixture.attempt.id },
      }),
      1,
    );
    console.log(
      'PASS: an old-epoch release is rejected before authority and its history is preserved by cleanup.',
    );

    // Deleted metadata must not become a new release association.
    await assert.rejects(
      () => retention.release(eligible.input),
      (error) => error.getStatus() === 409,
    );

    console.log(
      'PASS: cleaned-up identity remains unresolved and cannot recreate a release.',
    );
  } finally {
    try {
      if (ownsControl) {
        await database.client.authSession.deleteMany({
          where: { accountId },
        });
        await database.client.authLoginAttempt.deleteMany({
          where: { callerIssuer },
        });
        await database.client.authAdmissionReservation.deleteMany({
          where: { callerIssuer },
        });
        await database.client.authAdmissionNamespace.deleteMany({
          where: { id: { in: namespaceIds }, epoch: { in: [epoch, previousEpoch] } },
        });
        await database.client.account.deleteMany({
          where: { id: accountId },
        });

        const removed =
          await database.client.authAdmissionControl.deleteMany({
            where: { id: 'admission', epoch },
          });

        assert.equal(removed.count, 1);
        assert.equal(
          await database.client.authAdmissionReservation.count({
            where: { callerIssuer },
          }),
          0,
        );
        assert.equal(
          await database.client.authLoginAttempt.count({
            where: { callerIssuer },
          }),
          0,
        );
        assert.equal(
          await database.client.authSession.count({
            where: { accountId },
          }),
          0,
        );
        assert.equal(
          await database.client.authAdmissionNamespace.count({
            where: { id: { in: namespaceIds }, epoch: { in: [epoch, previousEpoch] } },
          }),
          0,
        );
        assert.equal(
          await database.client.account.count({
            where: { id: accountId },
          }),
          0,
        );

        console.log(
          'PASS: temporary retention fixtures and control record removed.',
        );
      }
    } finally {
      await database.onModuleDestroy();
    }
  }
}

main().catch(() => {
  console.error(
    'FAIL: activation retention check or fixture cleanup failed; details withheld.',
  );
  process.exitCode = 1;
});