import { DatabaseService } from '../database.service';
import * as admissionLock from './auth-admission-lock';
import { AuthActivationAcknowledgementService } from './auth-activation-acknowledgement.service';

describe('AuthActivationAcknowledgementService', () => {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const createdAt = new Date('2026-12-02T11:00:00.000Z');
  const acknowledgedAt = new Date('2026-12-02T11:30:00.000Z');
  const recoveryExpiresAt = new Date('2026-12-03T11:00:00.000Z');
  const expiresAt = new Date('2026-12-09T11:00:00.000Z');
  const confirmationUntil = new Date('2026-12-10T11:00:00.000Z');

  const epoch = '11111111-1111-4111-8111-111111111111';
  const namespaceId = '22222222-2222-4222-8222-222222222222';
  const attemptComponent = '33333333-3333-4333-8333-333333333333';
  const reservationId = '44444444-4444-4444-8444-444444444444';
  const attemptId = '55555555-5555-4555-8555-555555555555';
  const sessionId = '66666666-6666-4666-8666-666666666666';
  const otherId = '77777777-7777-4777-8777-777777777777';
  const activationId = 'ab'.repeat(32);
  const hour = BigInt(Math.floor(now.getTime() / 3_600_000));

  const findReservation = jest.fn();
  const queryRaw = jest.fn();

  const transactionClient = {
    authAdmissionReservation: {
      findUnique: findReservation,
    },
    $queryRaw: queryRaw,
  };

  const transaction = jest.fn(
    async (
      callback: (client: typeof transactionClient) => Promise<unknown>,
    ): Promise<unknown> => callback(transactionClient),
  );

  const database = {
    client: { $transaction: transaction },
  } as unknown as DatabaseService;

  const service = new AuthActivationAcknowledgementService(database);

  function input() {
    return {
      callerIssuer: 'urn:gigzlk:test:marketplace-bff',
      audience: 'MARKETPLACE' as const,
      contextBinding: 'internal-context-reference',
      namespaceId,
      attemptComponent,
      attemptId,
      sessionId,
      activationId,
    };
  }

  function reservation() {
    return {
      id: reservationId,
      namespaceId,
      attemptComponent,
      namespace: {
        epoch,
        hour,
        closedAt: null as Date | null,
      },
      callerIssuer: input().callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: input().contextBinding,
      operation: '/internal/v1/auth/login',
      state: 'CONSUMED',
      createdAt,
      consumedAt: createdAt,
      cancelledAt: null,
      recoveryExpiresAt,
      reconciliationPending: false,
      activationId: null,
      activationAcknowledgedAt: null,
      activationSessionId: null,
      activationSessionExpiresAt: null,
      activationConfirmationUntil: null,
    };
  }

  function attempt() {
    return {
      id: attemptId,
      reservationId,
      callerIssuer: input().callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: input().contextBinding,
      state: 'COMMITTED',
    };
  }

  function session() {
    return {
      id: sessionId,
      loginAttemptId: attemptId,
      audience: 'MARKETPLACE',
      expiresAt,
      revokedAt: null,
    };
  }

  function historicalReservation() {
    return {
      ...reservation(),
      activationId,
      activationAcknowledgedAt: acknowledgedAt,
      activationSessionId: sessionId,
      activationSessionExpiresAt: expiresAt,
      activationConfirmationUntil: confirmationUntil,
    };
  }

  function arrangeQueries(
    attempts: unknown[] = [attempt()],
    sessions: unknown[] = [session()],
    checkedAt: Date = now,
    recorded: unknown[] = [
      {
        activationAcknowledgedAt: now,
        activationSessionExpiresAt: expiresAt,
      },
    ],
  ) {
    queryRaw.mockReset();
    queryRaw
      .mockResolvedValueOnce(attempts)
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([{ now: checkedAt }])
      .mockResolvedValueOnce(recorded);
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
    arrangeQueries();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('records the first eligible acknowledgement', async () => {
    await expect(service.acknowledge(input())).resolves.toEqual({
      status: 'ACTIVATION_ACKNOWLEDGED',
      acknowledgedAt: now,
      sessionExpiresAt: expiresAt,
      sessionStatus: 'UNREVOKED_AT_CHECK',
    });

    expect(findReservation).toHaveBeenCalledWith({
      where: {
        namespaceId_attemptComponent: {
          namespaceId,
          attemptComponent,
        },
      },
      include: { namespace: true },
    });

    expect(queryRaw).toHaveBeenCalledTimes(4);
  });

  it('permits first acknowledgement after hourly namespace closure', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      namespace: {
        epoch,
        hour: hour - 1n,
        closedAt: new Date(now.getTime() - 60_000),
      },
    });

    await expect(service.acknowledge(input())).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
    });
  });

  it.each([
    { callerIssuer: 'urn:gigzlk:test:another-bff' },
    { audience: 'ADMIN' },
    { contextBinding: 'another-context' },
    { operation: '/internal/v1/auth/refresh' },
    {
      namespace: {
        epoch: otherId,
        hour,
        closedAt: null,
      },
    },
  ])('rejects mismatched reservation authority: %p', async (change) => {
    findReservation.mockResolvedValue({
      ...reservation(),
      ...change,
    });

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('leaves an unknown reservation unresolved', async () => {
    findReservation.mockResolvedValue(null);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('rejects an attempt associated with another reservation', async () => {
    arrangeQueries([{ ...attempt(), reservationId: otherId }]);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rejects a session associated with another attempt', async () => {
    arrangeQueries([attempt()], [{ ...session(), loginAttemptId: otherId }]);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each(['ADMITTED', 'CANCELLED', 'REJECTED', 'EXPIRED'])(
    'rejects first acknowledgement for a %s attempt',
    async (state) => {
      arrangeQueries([{ ...attempt(), state }]);

      await expect(service.acknowledge(input())).rejects.toMatchObject({
        status: 409,
      });

      expect(queryRaw).toHaveBeenCalledTimes(3);
    },
  );

  it('rejects a cancelled reservation', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      state: 'CANCELLED',
      cancelledAt: now,
    });

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('rejects first acknowledgement for a missing session', async () => {
    arrangeQueries([attempt()], []);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });
  });

  it('rejects first acknowledgement for a revoked session', async () => {
    arrangeQueries([attempt()], [{ ...session(), revokedAt: now }]);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });
  });

  it('rejects first acknowledgement exactly at the recovery deadline', async () => {
    findReservation.mockResolvedValue({
      ...reservation(),
      recoveryExpiresAt: now,
    });

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('rejects first acknowledgement exactly at session expiry', async () => {
    arrangeQueries([attempt()], [{ ...session(), expiresAt: now }]);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('rejects a final transition that records no acknowledgement', async () => {
    arrangeQueries([attempt()], [session()], now, []);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(4);
  });

  it('returns original confirmation on an identical historical retry', async () => {
    findReservation.mockResolvedValue(historicalReservation());

    await expect(service.acknowledge(input())).resolves.toEqual({
      status: 'ACTIVATION_ACKNOWLEDGED',
      acknowledgedAt,
      sessionExpiresAt: expiresAt,
      sessionStatus: 'UNREVOKED_AT_CHECK',
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('permits an identical historical retry after the recovery deadline', async () => {
    findReservation.mockResolvedValue({
      ...historicalReservation(),
      recoveryExpiresAt: new Date(now.getTime() - 1),
    });

    await expect(service.acknowledge(input())).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
      acknowledgedAt,
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('does not replace an existing activation identity', async () => {
    findReservation.mockResolvedValue({
      ...historicalReservation(),
      activationId: 'cd'.repeat(32),
    });

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('does not replace the acknowledged session association', async () => {
    findReservation.mockResolvedValue({
      ...historicalReservation(),
      activationSessionId: otherId,
    });

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });
  });

  it('reports historical acknowledgement without restoring a revoked session', async () => {
    findReservation.mockResolvedValue({
      ...historicalReservation(),
      state: 'CANCELLED',
      cancelledAt: now,
    });

    arrangeQueries(
      [{ ...attempt(), state: 'CANCELLED' }],
      [{ ...session(), revokedAt: now }],
    );

    await expect(service.acknowledge(input())).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
      acknowledgedAt,
      sessionStatus: 'REVOKED',
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('reports an expired session separately from historical acknowledgement', async () => {
    findReservation.mockResolvedValue(historicalReservation());
    arrangeQueries([attempt()], [session()], expiresAt);

    await expect(service.acknowledge(input())).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
      sessionStatus: 'EXPIRED',
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('reports unknown current validity when the acknowledged session is missing', async () => {
    findReservation.mockResolvedValue(historicalReservation());
    arrangeQueries([attempt()], []);

    await expect(service.acknowledge(input())).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
      sessionStatus: 'UNKNOWN',
    });
  });

  it('rejects historical confirmation exactly at its deadline when reconciliation is resolved', async () => {
    findReservation.mockResolvedValue(historicalReservation());
    arrangeQueries([attempt()], [session()], confirmationUntil);

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 409,
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('preserves historical confirmation beyond its window while reconciliation remains pending', async () => {
    findReservation.mockResolvedValue({
      ...historicalReservation(),
      reconciliationPending: true,
    });

    arrangeQueries(
      [attempt()],
      [session()],
      new Date(confirmationUntil.getTime() + 1),
    );

    await expect(service.acknowledge(input())).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
      acknowledgedAt,
      sessionStatus: 'EXPIRED',
    });

    expect(queryRaw).toHaveBeenCalledTimes(3);
  });

  it('fails closed when the current session expiry differs from saved acknowledgement metadata', async () => {
    findReservation.mockResolvedValue(historicalReservation());

    arrangeQueries(
      [attempt()],
      [
        {
          ...session(),
          expiresAt: new Date(expiresAt.getTime() + 1),
        },
      ],
    );

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('fails closed when database time moves behind the control timestamp', async () => {
    arrangeQueries([attempt()], [session()], new Date(now.getTime() - 1));

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('copies caller values before awaiting database work', async () => {
    const supplied = input();

    findReservation.mockImplementationOnce(() => {
      supplied.callerIssuer = 'urn:gigzlk:test:changed';
      supplied.contextBinding = 'changed-context';
      supplied.namespaceId = otherId;
      supplied.attemptComponent = otherId;
      supplied.attemptId = otherId;
      supplied.sessionId = otherId;
      supplied.activationId = 'cd'.repeat(32);

      return Promise.resolve(reservation());
    });

    await expect(service.acknowledge(supplied)).resolves.toMatchObject({
      status: 'ACTIVATION_ACKNOWLEDGED',
    });

    expect(queryRaw.mock.calls[0]).toContain(attemptId);
    expect(queryRaw.mock.calls[1]).toContain(sessionId);
    expect(queryRaw.mock.calls[3]).toContain(activationId);
    expect(queryRaw.mock.calls[3]).toContain(sessionId);
  });

  it('does not return confirmation when commit acknowledgement is lost', async () => {
    transaction.mockImplementationOnce(async (callback) => {
      await callback(transactionClient);
      throw new Error('PRIVATE_COMMIT_ACKNOWLEDGEMENT_FAILURE');
    });

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 503,
      response: {
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      },
    });
  });

  it('maps persistence failure to an operational error', async () => {
    queryRaw.mockReset();
    queryRaw.mockRejectedValueOnce(new Error('PRIVATE_STORAGE_FAILURE'));

    await expect(service.acknowledge(input())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('rejects malformed activation IDs before database work', async () => {
    await expect(
      service.acknowledge({
        ...input(),
        activationId: 'not-a-256-bit-hex-id',
      }),
    ).rejects.toMatchObject({
      status: 409,
    });

    expect(transaction).not.toHaveBeenCalled();
  });
});
