const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { DatabaseService } = require('../dist/database.service.js');
const {
  AuthActivationAcknowledgementService,
} = require('../dist/sessions/auth-activation-acknowledgement.service.js');
const {
  AuthAdmissionCancellationService,
} = require('../dist/sessions/auth-admission-cancellation.service.js');
const {
  AuthAdmissionReconciliationService,
} = require('../dist/sessions/auth-admission-reconciliation.service.js');

const database = new DatabaseService();

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const epoch = randomUUID();
const namespaceId = randomUUID();
const accountId = randomUUID();
const callerIssuer = `urn:gigzlk:test:activation-race:${randomUUID()}`;

let ownsControl = false;
let fixtureTime;

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function createIssuance() {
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
        state: 'CONSUMED',
        createdAt: fixtureTime,
        authorizationExpiresAt: new Date(
          fixtureTime.getTime() + 5 * 60_000,
        ),
        issuanceExpiresAt: new Date(
          fixtureTime.getTime() + 5 * 60_000,
        ),
        recoveryExpiresAt: new Date(
          fixtureTime.getTime() + DAY_MS,
        ),
        consumedAt: fixtureTime,
        reconciliationPending: true,
      },
    });

  const attempt = await database.client.authLoginAttempt.create({
    data: {
      reservationId: reservation.id,
      callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: reservation.contextBinding,
      state: 'COMMITTED',
      admittedAt: fixtureTime,
      issuanceExpiresAt: reservation.issuanceExpiresAt,
      recoveryExpiresAt: reservation.recoveryExpiresAt,
    },
  });

  const session = await database.client.authSession.create({
    data: {
      accountId,
      audience: 'MARKETPLACE',
      loginAttemptId: attempt.id,
      authenticatedAt: fixtureTime,
      createdAt: fixtureTime,
      expiresAt: new Date(
        fixtureTime.getTime() + 7 * DAY_MS,
      ),
    },
  });

  return {
    reservation,
    attempt,
    session,
    input: {
      callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: reservation.contextBinding,
      namespaceId,
      attemptComponent: reservation.attemptComponent,
      attemptId: attempt.id,
      sessionId: session.id,
      activationId: randomBytes(32).toString('hex'),
    },
  };
}

async function readIssuance(fixture) {
  const reservation =
    await database.client.authAdmissionReservation.findUniqueOrThrow({
      where: { id: fixture.reservation.id },
    });

  const attempt =
    await database.client.authLoginAttempt.findUniqueOrThrow({
      where: { id: fixture.attempt.id },
    });

  const session =
    await database.client.authSession.findUniqueOrThrow({
      where: { id: fixture.session.id },
    });

  return { reservation, attempt, session };
}

async function observeBlocking(waiterPid, blockerPid) {
  const deadline = Date.now() + 1_200;

  while (Date.now() < deadline) {
    const rows = await database.client.$queryRaw`
      SELECT
        ${blockerPid}::int =
        ANY(pg_blocking_pids(${waiterPid}::int)) AS "blocked"
    `;

    if (rows[0]?.blocked === true) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 15));
  }

  throw new Error('TEST_ONLY_EXPECTED_DATABASE_LOCK_WAIT');
}

// Hold the first transaction after its service callback.
// Observe the second transaction blocked in PostgreSQL before release.
async function runOrderedRace(firstOperation, secondOperation) {
  const firstReady = deferred();
  const secondReady = deferred();
  const releaseFirst = deferred();

  let firstPid;
  let secondPid;
  let firstResult;
  let secondSettled = false;

  const firstDatabase = {
    client: {
      $transaction: (callback) =>
        database.client.$transaction(
          async (transaction) => {
            const rows = await transaction.$queryRaw`
              SELECT pg_backend_pid() AS "pid"
            `;
            firstPid = rows[0].pid;

            const result = await callback(transaction);
            firstReady.resolve();
            await releaseFirst.promise;
            return result;
          },
          { timeout: 5_000 },
        ),
    },
  };

  const secondDatabase = {
    client: {
      $transaction: (callback) =>
        database.client.$transaction(
          async (transaction) => {
            const rows = await transaction.$queryRaw`
              SELECT pg_backend_pid() AS "pid"
            `;
            secondPid = rows[0].pid;
            secondReady.resolve();
            return callback(transaction);
          },
          { timeout: 5_000 },
        ),
    },
  };

  const first = Promise.resolve()
    .then(() => firstOperation(firstDatabase))
    .then(
      (value) => {
        firstResult = { status: 'fulfilled', value };
        firstReady.resolve();
        return firstResult;
      },
      (reason) => {
        firstResult = { status: 'rejected', reason };
        firstReady.resolve();
        return firstResult;
      },
    );

  let second;

  try {
    await firstReady.promise;

    if (firstResult?.status === 'rejected') {
      throw firstResult.reason;
    }

    second = Promise.resolve()
      .then(() => secondOperation(secondDatabase))
      .then(
        (value) => {
          secondSettled = true;
          secondReady.resolve();
          return { status: 'fulfilled', value };
        },
        (reason) => {
          secondSettled = true;
          secondReady.resolve();
          return { status: 'rejected', reason };
        },
      );

    await secondReady.promise;

    assert.ok(Number.isInteger(firstPid));
    assert.ok(Number.isInteger(secondPid));
    assert.notEqual(firstPid, secondPid);
    assert.equal(secondSettled, false);

    await observeBlocking(secondPid, firstPid);
    assert.equal(secondSettled, false);

    releaseFirst.resolve();

    return await Promise.all([first, second]);
  } finally {
    releaseFirst.resolve();

    // Complete every transaction before fixture cleanup.
    await Promise.allSettled(
      second ? [first, second] : [first],
    );
  }
}

function requireSuccess(result) {
  if (result.status === 'rejected') {
    throw result.reason;
  }
  return result.value;
}

function requireConflict(result) {
  assert.equal(result.status, 'rejected');
  assert.equal(typeof result.reason?.getStatus, 'function');
  assert.equal(result.reason.getStatus(), 409);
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
    const now = clocks[0]?.now;

    assert.ok(now instanceof Date);
    assert.ok(Number.isFinite(now.getTime()));

    const hour = BigInt(Math.floor(now.getTime() / HOUR_MS));
    const hourStart = Number(hour) * HOUR_MS;

    fixtureTime = new Date(hourStart - 2 * 60_000);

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

    await database.client.authAdmissionNamespace.create({
      data: {
        id: namespaceId,
        epoch,
        hour: hour - 1n,
        openedAt: new Date(hourStart - HOUR_MS),
        closedAt: new Date(hourStart),
      },
    });

    await database.client.account.create({
      data: {
        id: accountId,
        email: `activation-race-${accountId}@example.invalid`,
        emailNormalized: `activation-race-${accountId}@example.invalid`,
        passwordHash: 'TEST_ONLY_NOT_A_PASSWORD_HASH',
        status: 'ACTIVE',
        emailVerifiedAt: fixtureTime,
      },
    });

    // Cancellation acquires the shared lock first.
    const cancellationFirst = await createIssuance();

    const cancellationResults = await runOrderedRace(
      (db) =>
        new AuthAdmissionCancellationService(db).cancel(
          cancellationFirst.input,
        ),
      (db) =>
        new AuthActivationAcknowledgementService(db).acknowledge(
          cancellationFirst.input,
        ),
    );

    assert.deepEqual(
      requireSuccess(cancellationResults[0]),
      { status: 'CANCELLED' },
    );
    requireConflict(cancellationResults[1]);

    const cancelled = await readIssuance(cancellationFirst);

    assert.equal(cancelled.reservation.state, 'CANCELLED');
    assert.equal(
      cancelled.reservation.activationAcknowledgedAt,
      null,
    );
    assert.equal(cancelled.reservation.activationId, null);
    assert.equal(cancelled.attempt.state, 'CANCELLED');
    assert.ok(cancelled.session.revokedAt instanceof Date);

    console.log(
      'PASS: acknowledgement waits for cancellation and cannot restore cancelled issuance.',
    );

    // Acknowledgement acquires the shared lock first.
    const acknowledgementFirst = await createIssuance();

    const acknowledgementResults = await runOrderedRace(
      (db) =>
        new AuthActivationAcknowledgementService(db).acknowledge(
          acknowledgementFirst.input,
        ),
      (db) =>
        new AuthAdmissionCancellationService(db).cancel(
          acknowledgementFirst.input,
        ),
    );

    const confirmation = requireSuccess(
      acknowledgementResults[0],
    );

    assert.equal(
      confirmation.status,
      'ACTIVATION_ACKNOWLEDGED',
    );
    assert.equal(
      confirmation.sessionStatus,
      'UNREVOKED_AT_CHECK',
    );
    assert.deepEqual(
      requireSuccess(acknowledgementResults[1]),
      { status: 'CANCELLED' },
    );

    const afterCancellation =
      await readIssuance(acknowledgementFirst);

    assert.equal(
      afterCancellation.reservation.state,
      'CANCELLED',
    );
    assert.equal(
      afterCancellation.attempt.state,
      'CANCELLED',
    );
    assert.ok(
      afterCancellation.session.revokedAt instanceof Date,
    );
    assert.equal(
      afterCancellation.reservation.activationId,
      acknowledgementFirst.input.activationId,
    );
    assert.equal(
      afterCancellation.reservation.activationAcknowledgedAt.getTime(),
      confirmation.acknowledgedAt.getTime(),
    );

    console.log(
      'PASS: cancellation waits for acknowledgement, then revokes the session while preserving history.',
    );

    const historical =
      await new AuthActivationAcknowledgementService(
        database,
      ).acknowledge(acknowledgementFirst.input);

    assert.equal(
      historical.status,
      'ACTIVATION_ACKNOWLEDGED',
    );
    assert.equal(historical.sessionStatus, 'REVOKED');
    assert.equal(
      historical.acknowledgedAt.getTime(),
      confirmation.acknowledgedAt.getTime(),
    );

    const afterRetry =
      await readIssuance(acknowledgementFirst);

    assert.equal(
      afterRetry.session.revokedAt.getTime(),
      afterCancellation.session.revokedAt.getTime(),
    );

    console.log(
      'PASS: an identical retry returns historical acknowledgement without reversing revocation.',
    );

    // Identical concurrent acknowledgements.
    const duplicate = await createIssuance();

    const duplicateResults = await runOrderedRace(
      (db) =>
        new AuthActivationAcknowledgementService(db).acknowledge(
          duplicate.input,
        ),
      (db) =>
        new AuthActivationAcknowledgementService(db).acknowledge(
          duplicate.input,
        ),
    );

    const firstConfirmation = requireSuccess(
      duplicateResults[0],
    );
    const secondConfirmation = requireSuccess(
      duplicateResults[1],
    );

    assert.equal(
      firstConfirmation.status,
      'ACTIVATION_ACKNOWLEDGED',
    );
    assert.equal(
      secondConfirmation.status,
      'ACTIVATION_ACKNOWLEDGED',
    );
    assert.equal(
      firstConfirmation.acknowledgedAt.getTime(),
      secondConfirmation.acknowledgedAt.getTime(),
    );

    const afterDuplicate = await readIssuance(duplicate);

    assert.equal(
      afterDuplicate.reservation.activationId,
      duplicate.input.activationId,
    );
    assert.equal(
      afterDuplicate.reservation.activationAcknowledgedAt.getTime(),
      firstConfirmation.acknowledgedAt.getTime(),
    );
    assert.equal(afterDuplicate.session.revokedAt, null);

    console.log(
      'PASS: concurrent identical acknowledgements preserve one activation and its original timestamp.',
    );

    // Synthetic aged fixture for abandonment eligibility.
    const abandoned = await createIssuance();

    const expiredCreatedAt = new Date(
      fixtureTime.getTime() - 2 * DAY_MS,
    );
    const expiredIssuanceAt = new Date(
      expiredCreatedAt.getTime() + 5 * 60_000,
    );
    const expiredRecoveryAt = new Date(
      expiredCreatedAt.getTime() + DAY_MS,
    );

    await database.client.$transaction(async (transaction) => {
      await transaction.authAdmissionReservation.update({
        where: { id: abandoned.reservation.id },
        data: {
          createdAt: expiredCreatedAt,
          consumedAt: expiredCreatedAt,
          authorizationExpiresAt: expiredIssuanceAt,
          issuanceExpiresAt: expiredIssuanceAt,
          recoveryExpiresAt: expiredRecoveryAt,
        },
      });

      await transaction.authLoginAttempt.update({
        where: { id: abandoned.attempt.id },
        data: {
          admittedAt: expiredCreatedAt,
          issuanceExpiresAt: expiredIssuanceAt,
          recoveryExpiresAt: expiredRecoveryAt,
        },
      });

      await transaction.authSession.update({
        where: { id: abandoned.session.id },
        data: {
          authenticatedAt: expiredCreatedAt,
          createdAt: expiredCreatedAt,
          expiresAt: new Date(
            expiredCreatedAt.getTime() + 7 * DAY_MS,
          ),
        },
      });
    });

    const abandonmentResults = await runOrderedRace(
      (db) =>
        new AuthAdmissionReconciliationService(db).runBatch(),
      (db) =>
        new AuthActivationAcknowledgementService(db).acknowledge(
          abandoned.input,
        ),
    );

    assert.equal(
      requireSuccess(abandonmentResults[0]).resolvedReservations,
      1,
    );
    requireConflict(abandonmentResults[1]);

    const afterAbandonment = await readIssuance(abandoned);

    assert.equal(
      afterAbandonment.reservation.state,
      'CANCELLED',
    );
    assert.equal(
      afterAbandonment.reservation.reconciliationPending,
      false,
    );
    assert.equal(
      afterAbandonment.reservation.activationAcknowledgedAt,
      null,
    );
    assert.equal(
      afterAbandonment.attempt.state,
      'CANCELLED',
    );
    assert.ok(
      afterAbandonment.session.revokedAt instanceof Date,
    );

    console.log(
      'PASS: acknowledgement waits for abandonment and cannot restore abandoned issuance.',
    );

    // Before recovery expiry, acknowledgement wins the lock.
    // Post-deadline preservation is covered by the maintenance script.
    const custody = await createIssuance();

    const custodyResults = await runOrderedRace(
      (db) =>
        new AuthActivationAcknowledgementService(db).acknowledge(
          custody.input,
        ),
      (db) =>
        new AuthAdmissionReconciliationService(db).runBatch(),
    );

    const custodyConfirmation = requireSuccess(
      custodyResults[0],
    );

    assert.equal(
      custodyConfirmation.status,
      'ACTIVATION_ACKNOWLEDGED',
    );
    assert.equal(
      requireSuccess(custodyResults[1]).resolvedReservations,
      0,
    );

    const afterMaintenance = await readIssuance(custody);

    assert.equal(
      afterMaintenance.reservation.activationId,
      custody.input.activationId,
    );
    assert.equal(
      afterMaintenance.reservation.activationAcknowledgedAt.getTime(),
      custodyConfirmation.acknowledgedAt.getTime(),
    );
    assert.equal(
      afterMaintenance.reservation.state,
      'CONSUMED',
    );
    assert.equal(
      afterMaintenance.reservation.reconciliationPending,
      true,
    );
    assert.equal(
      afterMaintenance.attempt.state,
      'COMMITTED',
    );
    assert.equal(
      afterMaintenance.session.revokedAt,
      null,
    );

    console.log(
      'PASS: maintenance waits for acknowledgement and leaves acknowledged issuance unchanged.',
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
          where: { id: namespaceId, epoch },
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
            where: { id: namespaceId, epoch },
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
          'PASS: temporary activation-race fixtures and control record removed.',
        );
      }
    } finally {
      await database.onModuleDestroy();
    }
  }
}

main().catch(() => {
  console.error(
    'FAIL: activation race check or fixture cleanup failed; details withheld.',
  );
  process.exitCode = 1;
});