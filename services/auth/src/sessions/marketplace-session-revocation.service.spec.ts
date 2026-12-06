import { ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import * as control from './auth-admission-lock';
import {
  MarketplaceSessionRevocationAuthority,
  MarketplaceSessionRevocationService,
} from './marketplace-session-revocation.service';

describe('internal Marketplace session revocation', () => {
  const binding = {
    accountId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222',
  };
  const now = new Date('2026-12-06T12:00:00Z');
  const proof = Symbol('verified test proof');
  const query = jest.fn();
  const tx = { $queryRaw: query };
  const transaction = jest.fn(
    async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
  );
  const db = {
    client: { $transaction: transaction },
  } as unknown as DatabaseService;
  const resolve = jest.fn();
  const permission = jest.fn();
  const authority = {
    resolve,
    requireCurrentPermission: permission,
  } as MarketplaceSessionRevocationAuthority;
  const service = new MarketplaceSessionRevocationService(db, authority);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(control, 'lockAdmissionControl').mockReset().mockResolvedValue({
      epoch: 'test',
      activeHour: 1n,
      closedThroughHour: 0n,
      now,
    });
    transaction.mockReset().mockImplementation(async (run) => run(tx));
    resolve.mockReset().mockResolvedValue({ ...binding });
    permission.mockReset().mockResolvedValue(undefined);
    query
      .mockReset()
      .mockResolvedValueOnce([
        { id: binding.accountId, marketplaceAuthGeneration: 1 },
      ])
      .mockResolvedValueOnce([{ id: binding.sessionId }])
      .mockResolvedValueOnce([{ revokedAt: now, revokedSessions: 2 }]);
  });

  it('requires derived identity and current permission inside the control-first transaction', async () => {
    await expect(service.revoke(proof)).resolves.toEqual({
      status: 'MARKETPLACE_SESSIONS_REVOKED',
      revokedAt: now,
      revokedSessions: 2,
    });
    expect(resolve).toHaveBeenCalledWith(proof);
    expect(permission).toHaveBeenCalledWith(binding, tx);
    expect(
      jest.mocked(control.lockAdmissionControl).mock.invocationCallOrder[0],
    ).toBeLessThan(query.mock.invocationCallOrder[0]);
    expect(query.mock.invocationCallOrder[1]).toBeLessThan(
      permission.mock.invocationCallOrder[0],
    );
    expect(permission.mock.invocationCallOrder[0]).toBeLessThan(
      query.mock.invocationCallOrder[2],
    );
  });

  it('denies by default without opening a transaction', async () => {
    await expect(
      new MarketplaceSessionRevocationService(
        db,
        new MarketplaceSessionRevocationAuthority(),
      ).revoke(proof),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('default current-permission port also denies', async () => {
    await expect(
      new MarketplaceSessionRevocationAuthority().requireCurrentPermission(
        binding,
        tx as never,
      ),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
  });

  it.each([
    null,
    {},
    { ...binding, accountId: 'bad' },
    { ...binding, sessionId: 1 },
  ])('rejects malformed authority results %#', async (value) => {
    resolve.mockResolvedValue(value);
    await expect(service.revoke(proof)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not touch resources when control is unavailable', async () => {
    jest
      .mocked(control.lockAdmissionControl)
      .mockRejectedValue(control.admissionUnavailable());
    await expect(service.revoke(proof)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(query).not.toHaveBeenCalled();
    expect(permission).not.toHaveBeenCalled();
  });

  it.each([0, 2147483647])(
    'does not wrap or revoke when the generation cannot advance: %i',
    async (generation) => {
      query
        .mockReset()
        .mockResolvedValueOnce([
          { id: binding.accountId, marketplaceAuthGeneration: generation },
        ]);
      await expect(service.revoke(proof)).rejects.toMatchObject({
        response: { code: 'AUTH_UNAVAILABLE' },
      });
      expect(query).toHaveBeenCalledTimes(1);
      expect(permission).not.toHaveBeenCalled();
    },
  );

  it('does not mutate when current action permission is denied', async () => {
    permission.mockRejectedValue(
      new ForbiddenException({ code: 'ACTION_DENIED' }),
    );
    await expect(service.revoke(proof)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(query).toHaveBeenCalledTimes(2);
  });

  it.each([{ sessions: [] }, { sessions: [{ id: 'another-session' }] }])(
    'rejects a missing/unbound initiating session %#',
    async ({ sessions }) => {
      query
        .mockReset()
        .mockResolvedValueOnce([
          { id: binding.accountId, marketplaceAuthGeneration: 1 },
        ])
        .mockResolvedValueOnce(sessions);
      await expect(service.revoke(proof)).rejects.toMatchObject({
        response: { code: 'SESSION_INVALID' },
      });
      expect(permission).not.toHaveBeenCalled();
    },
  );

  it('rejects invalid initiating-session eligibility at the final statement', async () => {
    query
      .mockReset()
      .mockResolvedValueOnce([
        { id: binding.accountId, marketplaceAuthGeneration: 1 },
      ])
      .mockResolvedValueOnce([{ id: binding.sessionId }])
      .mockResolvedValueOnce([{ revokedAt: null, revokedSessions: 0 }]);
    await expect(service.revoke(proof)).rejects.toMatchObject({
      response: { code: 'SESSION_INVALID' },
    });
  });

  it('does not report success when commit acknowledgement is uncertain', async () => {
    transaction.mockImplementation(async (run) => {
      await run(tx);
      throw new Error('private transport diagnostic');
    });
    await expect(service.revoke(proof)).rejects.toMatchObject({
      response: {
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      },
    });
  });
});
