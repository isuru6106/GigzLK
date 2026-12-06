import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import * as admissionLock from './auth-admission-lock';
import { MarketplaceSessionService } from './marketplace-session.service';

describe('MarketplaceSessionService', () => {
  const accountId = 'b5718a95-f11f-4cfe-91dc-55d595af8dbc';
  const sessionId = 'ddce7093-c348-401a-a59e-1493fcbebdeb';
  const credentialVersion = 7;
  const authenticatedAt = new Date('2026-11-19T10:00:00.000Z');
  const sessionExpiresAt = new Date('2026-11-26T10:00:00.000Z');

  const queryRaw = jest.fn();
  const create = jest.fn();

  const transactionClient = {
    $queryRaw: queryRaw,
    authSession: { create },
  };

  const transaction = jest.fn(
    async (
      callback: (client: typeof transactionClient) => Promise<unknown>,
    ): Promise<unknown> => callback(transactionClient),
  );

  const database = {
    client: {
      $transaction: transaction,
    },
  } as unknown as DatabaseService;

  const service = new MarketplaceSessionService(database);

  function eligibleAccounts() {
    return [
      {
        id: accountId,
        status: 'ACTIVE',
        emailVerifiedAt: new Date('2026-11-18T10:00:00.000Z'),
        credentialVersion,
        marketplaceAuthGeneration: 1,
      },
    ];
  }

  beforeEach(() => {
    jest
      .spyOn(admissionLock, 'lockAdmissionControl')
      .mockReset()
      .mockResolvedValue({
        epoch: 'test-epoch',
        activeHour: 0n,
        closedThroughHour: -1n,
        now: authenticatedAt,
      });
    queryRaw.mockReset();
    create.mockReset();
    transaction.mockClear();

    jest.useFakeTimers();
    jest.setSystemTime(authenticatedAt);

    queryRaw.mockResolvedValue(eligibleAccounts());

    create.mockResolvedValue({
      id: sessionId,
      expiresAt: sessionExpiresAt,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('takes the control lock before the account lock', async () => {
    await service.createForAccount(
      accountId,
      authenticatedAt,
      credentialVersion,
      1,
    );
    expect(admissionLock.lockAdmissionControl).toHaveBeenCalledWith(
      transactionClient,
    );
    expect(
      jest.mocked(admissionLock.lockAdmissionControl).mock
        .invocationCallOrder[0],
    ).toBeLessThan(queryRaw.mock.invocationCallOrder[0]);
  });

  it('rejects a validation result from before Marketplace revocation', async () => {
    queryRaw.mockResolvedValue([
      { ...eligibleAccounts()[0], marketplaceAuthGeneration: 2 },
    ]);
    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([undefined, 0, -1, 1.5, NaN, 2147483648])(
    'rejects missing/invalid supplied generation %#',
    async (generation) => {
      await expect(
        service.createForAccount(
          accountId,
          authenticatedAt,
          credentialVersion,
          generation as number,
        ),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it('does not read accounts or create sessions when control is unavailable', async () => {
    jest
      .mocked(admissionLock.lockAdmissionControl)
      .mockRejectedValue(admissionLock.admissionUnavailable());
    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('persists authentication time and a seven-day absolute deadline', async () => {
    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).resolves.toEqual({
      sessionId,
      audience: 'marketplace',
      sessionExpiresAt,
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        accountId,
        audience: 'MARKETPLACE',
        authenticatedAt,
        createdAt: authenticatedAt,
        expiresAt: sessionExpiresAt,
      },
      select: {
        id: true,
        expiresAt: true,
      },
    });
  });

  it.each([
    ['missing account', []],
    [
      'pending account',
      [
        {
          id: accountId,
          status: 'PENDING_VERIFICATION',
          emailVerifiedAt: null,
          credentialVersion,
          marketplaceAuthGeneration: 1,
        },
      ],
    ],
    [
      'disabled account',
      [
        {
          id: accountId,
          status: 'DISABLED',
          emailVerifiedAt: new Date('2026-11-18T10:00:00.000Z'),
          credentialVersion,
          marketplaceAuthGeneration: 1,
        },
      ],
    ],
    [
      'active account without verified email',
      [
        {
          id: accountId,
          status: 'ACTIVE',
          emailVerifiedAt: null,
          credentialVersion,
          marketplaceAuthGeneration: 1,
        },
      ],
    ],
  ])('rejects %s without creating a session', async (_label, accounts) => {
    queryRaw.mockResolvedValue(accounts);

    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects credentials whose version changed before session creation', async () => {
    queryRaw.mockResolvedValue([
      {
        ...eligibleAccounts()[0],
        credentialVersion: credentialVersion + 1,
      },
    ]);

    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      },
      status: 401,
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('checks the version returned after the account lookup completes', async () => {
    let completeLookup!: (accounts: unknown[]) => void;

    queryRaw.mockReturnValueOnce(
      new Promise<unknown[]>((resolve) => {
        completeLookup = resolve;
      }),
    );

    const pending = service.createForAccount(
      accountId,
      authenticatedAt,
      credentialVersion,
      1,
    );

    const rejection = expect(pending).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(create).not.toHaveBeenCalled();

    completeLookup([
      {
        ...eligibleAccounts()[0],
        credentialVersion: credentialVersion + 1,
      },
    ]);

    await rejection;

    expect(create).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid credential version before database work: %p',
    async (version) => {
      await expect(
        service.createForAccount(accountId, authenticatedAt, version, 1),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(transaction).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('does not create a session before the eligibility lookup completes', async () => {
    let completeLookup!: (accounts: unknown[]) => void;

    queryRaw.mockReturnValue(
      new Promise<unknown[]>((resolve) => {
        completeLookup = resolve;
      }),
    );

    const pending = service.createForAccount(
      accountId,
      authenticatedAt,
      credentialVersion,
      1,
    );

    expect(create).not.toHaveBeenCalled();

    completeLookup(eligibleAccounts());

    await pending;

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('does not extend the deadline when session creation is delayed', async () => {
    const delayedTime = new Date('2026-11-19T10:05:00.000Z');

    queryRaw.mockImplementationOnce(() => {
      jest.setSystemTime(delayedTime);
      return Promise.resolve(eligibleAccounts());
    });

    await service.createForAccount(
      accountId,
      authenticatedAt,
      credentialVersion,
      1,
    );

    expect(create).toHaveBeenCalledWith({
      data: {
        accountId,
        audience: 'MARKETPLACE',
        authenticatedAt,
        createdAt: delayedTime,
        expiresAt: sessionExpiresAt,
      },
      select: {
        id: true,
        expiresAt: true,
      },
    });
  });

  it.each([
    ['invalid date', new Date(NaN)],
    ['before the Unix epoch', new Date(-1)],
    ['future date', new Date('2026-11-19T10:00:00.001Z')],
  ])('rejects an authentication time with %s', async (_label, value) => {
    await expect(
      service.createForAccount(accountId, value, credentialVersion, 1),
    ).rejects.toMatchObject({
      response: {
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      },
    });

    expect(transaction).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects creation at the absolute session deadline', async () => {
    jest.setSystemTime(sessionExpiresAt);

    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(create).not.toHaveBeenCalled();
  });

  it('rejects creation if the deadline passes during the account lookup', async () => {
    queryRaw.mockImplementationOnce(() => {
      jest.setSystemTime(sessionExpiresAt);
      return Promise.resolve(eligibleAccounts());
    });

    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(create).not.toHaveBeenCalled();
  });

  it('copies authentication time before awaiting database work', async () => {
    const suppliedTime = new Date(authenticatedAt.getTime());

    queryRaw.mockImplementationOnce(() => {
      suppliedTime.setTime(0);
      return Promise.resolve(eligibleAccounts());
    });

    await service.createForAccount(
      accountId,
      suppliedTime,
      credentialVersion,
      1,
    );

    expect(create).toHaveBeenCalledWith({
      data: {
        accountId,
        audience: 'MARKETPLACE',
        authenticatedAt,
        createdAt: authenticatedAt,
        expiresAt: sessionExpiresAt,
      },
      select: {
        id: true,
        expiresAt: true,
      },
    });
  });

  it('hides database lookup failures', async () => {
    queryRaw.mockRejectedValue(new Error('PRIVATE_DATABASE_DETAILS'));

    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      },
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('maps session-write failures to service unavailable', async () => {
    create.mockRejectedValue(new Error('PRIVATE_INSERT_DETAILS'));

    await expect(
      service.createForAccount(
        accountId,
        authenticatedAt,
        credentialVersion,
        1,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
