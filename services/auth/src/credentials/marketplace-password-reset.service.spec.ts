import { ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import * as control from '../sessions/auth-admission-lock';
import {
  MarketplacePasswordResetAuthority,
  MarketplacePasswordResetService,
} from './marketplace-password-reset.service';

describe('isolated reset service', () => {
  const actualArgon2 = jest.requireActual<typeof import('argon2')>('argon2');
  const accountId = '11111111-1111-4111-8111-111111111111';
  const proofId = '22222222-2222-4222-8222-222222222222';
  const callerIssuer = 'urn:test:reset';
  const now = new Date('2026-12-06T12:00:00Z');
  const token = 'gpr1.' + Buffer.alloc(32).toString('base64url');
  const password = 'a new test password';
  const query = jest.fn(),
    discovery = jest.fn();
  const tx = { $queryRaw: query };
  const transaction = jest.fn(
    async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
  );
  const db = {
    client: {
      $transaction: transaction,
      passwordResetProof: { findUnique: discovery },
    },
  } as unknown as DatabaseService;
  const authority = {
    resolveIssue: jest.fn(),
    requireIssuePermission: jest.fn(),
    resolveConsumption: jest.fn(),
    requireConsumptionPermission: jest.fn(),
  };
  const service = new MarketplacePasswordResetService(db, authority);
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(actualArgon2, 'hash').mockResolvedValue('$argon2id$synthetic');
    jest.spyOn(control, 'lockAdmissionControl').mockResolvedValue({
      epoch: 'test',
      activeHour: 1n,
      closedThroughHour: 0n,
      now,
    });
    transaction.mockImplementation(async (run) => run(tx));
    authority.resolveIssue.mockResolvedValue({
      accountId,
      callerIssuer,
      expiresAt: now,
    });
    authority.resolveConsumption.mockResolvedValue({ callerIssuer });
    discovery.mockResolvedValue({ id: proofId, accountId, callerIssuer });
    query
      .mockResolvedValueOnce([{ id: accountId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: proofId }])
      .mockResolvedValueOnce([
        { resetAt: now, changed: 1, consumed: 1, revokedSessions: 0 },
      ]);
  });
  afterEach(() => jest.restoreAllMocks());
  it('denies default authority before database access', async () => {
    const denied = new MarketplacePasswordResetService(
      db,
      new MarketplacePasswordResetAuthority(),
    );
    await expect(denied.issue({})).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    await expect(denied.consume({}, token, password)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(transaction).not.toHaveBeenCalled();
  });
  it('consumes using stored target and current permission after ordered locks', async () => {
    await expect(service.consume({}, token, password)).resolves.toEqual({
      status: 'PASSWORD_RESET',
      resetAt: now,
      revokedSessions: 0,
    });
    expect(authority.requireConsumptionPermission).toHaveBeenCalledWith(
      { callerIssuer },
      { accountId, proofId },
      tx,
    );
    expect(
      authority.requireConsumptionPermission.mock.invocationCallOrder[0],
    ).toBeLessThan(query.mock.invocationCallOrder[3]);
    expect(actualArgon2.hash).toHaveBeenCalledWith(
      password,
      expect.any(Object),
    );
  });
  it('does not start a transaction for unknown or differently owned proofs', async () => {
    discovery
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: proofId, accountId, callerIssuer: 'other' });
    for (let i = 0; i < 2; i++)
      await expect(service.consume({}, token, password)).rejects.toMatchObject({
        response: { code: 'PASSWORD_RESET_PROOF_INVALID' },
      });
    expect(transaction).not.toHaveBeenCalled();
  });
  it('rejects malformed proofs before discovery', async () => {
    await expect(
      service.consume({}, token + '=', password),
    ).rejects.toMatchObject({
      response: { code: 'PASSWORD_RESET_PROOF_INVALID' },
    });
    expect(discovery).not.toHaveBeenCalled();
  });
  it('preserves current permission denial without mutation', async () => {
    authority.requireConsumptionPermission.mockRejectedValue(
      new ForbiddenException(),
    );
    await expect(service.consume({}, token, password)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('conceals expired, consumed and stale proof outcomes', async () => {
    query
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: proofId }])
      .mockResolvedValueOnce([
        { resetAt: null, changed: 0, consumed: 0, revokedSessions: 0 },
      ]);
    await expect(service.consume({}, token, password)).rejects.toMatchObject({
      response: { code: 'PASSWORD_RESET_PROOF_INVALID' },
    });
  });
  it('does not claim success after uncertain commit', async () => {
    transaction.mockImplementation(async (run) => {
      await run(tx);
      throw new Error('synthetic commit failure');
    });
    await expect(service.consume({}, token, password)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
  });
  it('rejects unsupported audience scope before proof mutation', async () => {
    query
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: proofId, audience: 'ADMIN' }]);
    await expect(service.consume({}, token, password)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(query).toHaveBeenCalledTimes(2);
  });
  it('issues only a digest-bound proof after current issue permission', async () => {
    query
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: proofId, expiresAt: now }]);
    const result = await service.issue({});
    expect(result.token).toMatch(/^gpr1\.[A-Za-z0-9_-]{43}$/);
    expect(authority.requireIssuePermission).toHaveBeenCalledTimes(1);
    const calls = query.mock.calls as unknown[][];
    expect(calls[1].slice(1)).not.toContain(result.token);
  });
  it('requires explicit valid expiry without a production default', async () => {
    authority.resolveIssue.mockResolvedValue({ accountId, callerIssuer });
    await expect(service.issue({})).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(transaction).not.toHaveBeenCalled();
  });
  it('rejects a permission adapter changing the resolved deadline', async () => {
    authority.requireIssuePermission.mockImplementation(
      (binding: { expiresAt: Date }) => {
        binding.expiresAt.setTime(now.getTime() + 86400000);
      },
    );
    await expect(service.issue({})).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
