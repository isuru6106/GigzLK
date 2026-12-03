import { DatabaseService } from '../database.service';
import * as admissionLock from './auth-admission-lock';
import {
  AuthActivationRetentionService,
  AuthRetentionReleaseAuthority,
} from './auth-activation-retention.service';

describe('AuthActivationRetentionService', () => {
  const HOUR_MS = 60 * 60_000;
  const DAY_MS = 24 * HOUR_MS;

  const now = new Date('2026-12-03T12:00:00.000Z');
  const createdAt = new Date(now.getTime() - 10 * DAY_MS);
  const sessionExpiresAt = new Date(now.getTime() - 2 * DAY_MS);
  const confirmationUntil = new Date(sessionExpiresAt.getTime() + DAY_MS);

  const epoch = '11111111-1111-4111-8111-111111111111';
  const namespaceId = '22222222-2222-4222-8222-222222222222';
  const attemptComponent = '33333333-3333-4333-8333-333333333333';
  const reservationId = '44444444-4444-4444-8444-444444444444';
  const attemptId = '55555555-5555-4555-8555-555555555555';
  const sessionId = '66666666-6666-4666-8666-666666666666';
  const otherId = '77777777-7777-4777-8777-777777777777';

  const activationId = 'ab'.repeat(32);
  const releaseId = 'cd'.repeat(32);
  const hour = BigInt(Math.floor(now.getTime() / HOUR_MS));

  const findReservation = jest.fn();
  const queryRaw = jest.fn();
  const updateReservations = jest.fn();

  // Synthetic authority implementation, used only in these tests.
  const requireRelease = jest.fn();

  const syntheticAuthority: AuthRetentionReleaseAuthority = {
    requireRelease,
  };

  const transactionClient = {
    $queryRaw: queryRaw,
    authAdmissionReservation: {
      findUnique: findReservation,
      updateMany: updateReservations,
    },
  };

  const transaction = jest.fn(
    async (
      callback: (client: typeof transactionClient) => Promise<unknown>,
    ): Promise<unknown> => callback(transactionClient),
  );

  const database = {
    client: { $transaction: transaction },
  } as unknown as DatabaseService;

  const service = new AuthActivationRetentionService(
    database,
    syntheticAuthority,
  );

  function input() {
    return {
      callerIssuer: 'urn:gigzlk:test:marketplace-bff',
      namespaceId,
      attemptComponent,
      activationId,
      sessionId,
      releaseId,
    };
  }

  function reservation() {
    return {
      id: reservationId,
      callerIssuer: input().callerIssuer,
      audience: 'MARKETPLACE',
      operation: '/internal/v1/auth/login',
      contextBinding: 'internal-context-reference',
      state: 'CANCELLED',
      createdAt,
      recoveryExpiresAt: new Date(createdAt.getTime() + DAY_MS),
      issuanceExpiresAt: new Date(createdAt.getTime() + 5 * 60_000),
      reconciliationPending: false,
      activationId,
      activationAcknowledgedAt: new Date(createdAt.getTime() + 60_000),
      activationSessionId: sessionId,
      activationSessionExpiresAt: sessionExpiresAt,
      activationConfirmationUntil: confirmationUntil,
      retentionReleaseId: null,
      retentionReleasedAt: null,
      namespace: {
        epoch,
        hour: hour - 72n,
        closedAt: new Date(now.getTime() - 72 * HOUR_MS),
      },
      attempt: {
        id: attemptId,
        callerIssuer: input().callerIssuer,
        audience: 'MARKETPLACE',
        contextBinding: 'internal-context-reference',
        state: 'CANCELLED',
        session: {
          id: sessionId,
          audience: 'MARKETPLACE',
          expiresAt: sessionExpiresAt,
          revokedAt: createdAt,
        },
      },
    };
  }

  beforeEach(() => {
    jest.resetAllMocks();

    jest.spyOn(admissionLock, 'lockAdmissionControl').mockResolvedValue({
      epoch,
      activeHour: hour,
      closedThroughHour: hour - 1n,
      now,
    });

    transaction.mockImplementation(async (callback) =>
      callback(transactionClient),
    );

    findReservation.mockResolvedValue(reservation());
    requireRelease.mockResolvedValue(undefined);
    queryRaw.mockResolvedValue([{ now }]);
    updateReservations.mockResolvedValue({ count: 1 });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('denies release through the default authority adapter', async () => {
    const deniedService = new AuthActivationRetentionService(
      database,
      new AuthRetentionReleaseAuthority(),
    );

    await expect(deniedService.release(input())).rejects.toMatchObject({
      status: 503,
    });

    expect(queryRaw).not.toHaveBeenCalled();
    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('records release after synthetic authority confirmation and elapsed retention windows', async () => {
    await expect(service.release(input())).resolves.toEqual({
      status: 'RELEASED',
      releasedAt: now,
    });

    expect(requireRelease).toHaveBeenCalledWith(input());

    expect(updateReservations).toHaveBeenCalledWith({
      where: {
        id: reservationId,
        retentionReleaseId: null,
        retentionReleasedAt: null,
        reconciliationPending: false,
        state: { in: ['CANCELLED', 'EXPIRED'] },
        activationId,
        activationSessionId: sessionId,
        activationConfirmationUntil: { lte: now },
        recoveryExpiresAt: { lte: now },
        issuanceExpiresAt: { lte: now },
      },
      data: {
        retentionReleaseId: releaseId,
        retentionReleasedAt: now,
      },
    });

    expect(requireRelease.mock.invocationCallOrder[0]).toBeLessThan(
      updateReservations.mock.invocationCallOrder[0],
    );
  });

  it('does not release when reference-resolution authority is unavailable', async () => {
    requireRelease.mockRejectedValue(admissionLock.admissionUnavailable());

    await expect(service.release(input())).rejects.toMatchObject({
      status: 503,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('leaves an unknown reservation unresolved', async () => {
    findReservation.mockResolvedValue(null);

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(requireRelease).not.toHaveBeenCalled();
    expect(updateReservations).not.toHaveBeenCalled();
  });

  it.each([
    { callerIssuer: 'urn:gigzlk:test:another-bff' },
    { audience: 'ADMIN' },
    { operation: '/internal/v1/auth/refresh' },
    { activationId: 'ef'.repeat(32) },
    { activationSessionId: otherId },
    { activationAcknowledgedAt: null },
    { activationSessionExpiresAt: null },
    { activationConfirmationUntil: null },
  ])(
    'rejects mismatched or missing acknowledgement metadata: %p',
    async (change) => {
      findReservation.mockResolvedValue({
        ...reservation(),
        ...change,
      });

      await expect(service.release(input())).rejects.toMatchObject({
        status: 409,
      });

      expect(requireRelease).not.toHaveBeenCalled();
      expect(updateReservations).not.toHaveBeenCalled();
    },
  );

  it('rejects an old restore epoch', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      namespace: {
        ...stored.namespace,
        epoch: otherId,
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(requireRelease).not.toHaveBeenCalled();
  });

  it('rejects pending reconciliation', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      reconciliationPending: true,
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it.each(['RESERVED', 'CONSUMED'])(
    'rejects a nonterminal %s reservation',
    async (state) => {
      findReservation.mockResolvedValue({
        ...reservation(),
        state,
      });

      await expect(service.release(input())).rejects.toMatchObject({
        status: 409,
      });

      expect(updateReservations).not.toHaveBeenCalled();
    },
  );

  it('rejects an open namespace', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      namespace: {
        ...stored.namespace,
        closedAt: null,
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects a namespace beyond the permanent closure boundary', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      namespace: {
        ...stored.namespace,
        hour,
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('preserves records until the namespace safety period ends', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      namespace: {
        ...stored.namespace,
        closedAt: new Date(now.getTime() - 48 * HOUR_MS + 1),
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('permits release exactly at the namespace retention boundary', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      namespace: {
        ...stored.namespace,
        closedAt: new Date(now.getTime() - 48 * HOUR_MS),
      },
    });

    await expect(service.release(input())).resolves.toMatchObject({
      status: 'RELEASED',
    });
  });

  it('preserves records until the confirmation window ends', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      activationConfirmationUntil: new Date(now.getTime() + 1),
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('permits release exactly at the confirmation retention boundary', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      activationConfirmationUntil: now,
    });

    await expect(service.release(input())).resolves.toMatchObject({
      status: 'RELEASED',
    });
  });

  it('preserves records until recovery has ended', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      recoveryExpiresAt: new Date(now.getTime() + 1),
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects an attempt with mismatched ownership', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      attempt: {
        ...stored.attempt,
        contextBinding: 'another-context',
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects a committed attempt that has not reached terminal state', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      attempt: {
        ...stored.attempt,
        state: 'COMMITTED',
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects a mismatched session association', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      attempt: {
        ...stored.attempt,
        session: {
          ...stored.attempt.session,
          id: otherId,
        },
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects session expiry differing from retained acknowledgement metadata', async () => {
    const stored = reservation();

    findReservation.mockResolvedValue({
      ...stored,
      attempt: {
        ...stored.attempt,
        session: {
          ...stored.attempt.session,
          expiresAt: new Date(sessionExpiresAt.getTime() + 1),
        },
      },
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('permits release of retained history with no remaining attempt', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      attempt: null,
    });

    await expect(service.release(input())).resolves.toMatchObject({
      status: 'RELEASED',
    });
  });

  it('returns the original release timestamp for an authorized identical retry', async () => {
    const originalReleasedAt = new Date(now.getTime() - 60_000);

    findReservation.mockResolvedValue({
      ...reservation(),
      retentionReleaseId: releaseId,
      retentionReleasedAt: originalReleasedAt,
    });

    await expect(service.release(input())).resolves.toEqual({
      status: 'RELEASED',
      releasedAt: originalReleasedAt,
    });

    expect(requireRelease).toHaveBeenCalledWith(input());
    expect(queryRaw).not.toHaveBeenCalled();
    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('requires authority again before returning an existing release', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      retentionReleaseId: releaseId,
      retentionReleasedAt: now,
    });

    requireRelease.mockRejectedValue(admissionLock.admissionUnavailable());

    await expect(service.release(input())).rejects.toMatchObject({
      status: 503,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('does not replace an existing release identity', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      retentionReleaseId: 'ef'.repeat(32),
      retentionReleasedAt: now,
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('fails closed for partially populated release metadata', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      retentionReleaseId: releaseId,
      retentionReleasedAt: null,
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 503,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects database time behind the control timestamp', async () => {
    queryRaw.mockResolvedValue([{ now: new Date(now.getTime() - 1) }]);

    await expect(service.release(input())).rejects.toMatchObject({
      status: 503,
    });

    expect(updateReservations).not.toHaveBeenCalled();
  });

  it('rejects a conditional update that did not release exactly one reservation', async () => {
    updateReservations.mockResolvedValue({ count: 0 });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 409,
    });
  });

  it('snapshots and freezes caller-owned input before asynchronous work', async () => {
    const supplied = input();

    requireRelease.mockImplementationOnce(
      (
        binding: Parameters<AuthRetentionReleaseAuthority['requireRelease']>[0],
      ) => {
        expect(Object.isFrozen(binding)).toBe(true);
        expect(binding).toEqual(input());

        supplied.callerIssuer = 'urn:gigzlk:test:changed';
        supplied.activationId = 'ef'.repeat(32);
        supplied.sessionId = otherId;
        supplied.releaseId = '12'.repeat(32);

        return Promise.resolve();
      },
    );

    await expect(service.release(supplied)).resolves.toMatchObject({
      status: 'RELEASED',
    });

    expect(updateReservations).toHaveBeenCalledWith({
      where: {
        id: reservationId,
        retentionReleaseId: null,
        retentionReleasedAt: null,
        reconciliationPending: false,
        state: { in: ['CANCELLED', 'EXPIRED'] },
        activationId,
        activationSessionId: sessionId,
        activationConfirmationUntil: { lte: now },
        recoveryExpiresAt: { lte: now },
        issuanceExpiresAt: { lte: now },
      },
      data: {
        retentionReleaseId: releaseId,
        retentionReleasedAt: now,
      },
    });
  });

  it('validates the same release identity it passes to authority and persistence', async () => {
    const supplied = input();
    const readReleaseId = jest
      .fn()
      .mockReturnValueOnce(releaseId)
      .mockReturnValue('invalid-release-id');
    Object.defineProperty(supplied, 'releaseId', { get: readReleaseId });

    await expect(service.release(supplied)).resolves.toMatchObject({
      status: 'RELEASED',
    });

    expect(readReleaseId).toHaveBeenCalledTimes(1);
    expect(requireRelease).toHaveBeenCalledWith(input());
    expect(updateReservations).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { retentionReleaseId: releaseId, retentionReleasedAt: now },
      }),
    );
  });

  it('maps persistence failure to an operational error', async () => {
    updateReservations.mockRejectedValue(new Error('PRIVATE_STORAGE_FAILURE'));

    await expect(service.release(input())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('does not confirm release when commit acknowledgement is lost', async () => {
    transaction.mockImplementationOnce(async (callback) => {
      await callback(transactionClient);
      throw new Error('PRIVATE_COMMIT_ACKNOWLEDGEMENT_FAILURE');
    });

    await expect(service.release(input())).rejects.toMatchObject({
      status: 503,
      response: {
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      },
    });
  });

  it('rejects malformed input before database work', async () => {
    await expect(
      service.release({
        ...input(),
        releaseId: 'invalid',
      }),
    ).rejects.toMatchObject({
      status: 409,
    });

    expect(transaction).not.toHaveBeenCalled();
    expect(requireRelease).not.toHaveBeenCalled();
  });
});
