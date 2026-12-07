import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import * as control from './auth-admission-lock';
import { AuthSessionRecoveryService } from './auth-session-recovery.service';
import {
  MarketplaceLoginReferenceAuthority,
  MarketplaceLoginReferenceService,
} from './marketplace-login-reference.service';

describe('isolated login reference adapter', () => {
  const attemptId = '11111111-1111-4111-8111-111111111111',
    sessionId = '22222222-2222-4222-8222-222222222222';
  const binding = {
    callerIssuer: 'urn:test:bff',
    audience: 'MARKETPLACE' as const,
    contextBinding: 'synthetic-context',
    attemptId,
  };
  const now = new Date('2026-12-07T12:00:00Z');
  const query = jest.fn(),
    find = jest.fn(),
    resolve = jest.fn(),
    permission = jest.fn(),
    cancel = jest.fn();
  const tx = { $queryRaw: query, authSession: { findUnique: find } };
  const transaction = jest.fn(
    async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
  );
  const db = {
    client: { $transaction: transaction },
  } as unknown as DatabaseService;
  const authority = { resolve, requireCurrentPermission: permission };
  const recovery = {
    cancelAttempt: cancel,
  } as unknown as AuthSessionRecoveryService;
  const service = new MarketplaceLoginReferenceService(db, authority, recovery);
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(control, 'lockAdmissionControl').mockResolvedValue({
      epoch: 'test',
      activeHour: 1n,
      closedThroughHour: 0n,
      now,
    });
    resolve.mockResolvedValue({ ...binding });
    find.mockResolvedValue({ id: sessionId, accountId: attemptId });
    transaction.mockImplementation(async (run) => run(tx));
    query
      .mockResolvedValueOnce([{ id: attemptId }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          state: 'COMMITTED',
          sessionId,
          expiresAt: now,
          audience: 'MARKETPLACE',
          valid: true,
        },
      ]);
    cancel.mockImplementation(
      async (
        _binding: unknown,
        _id: string,
        check: (value: typeof tx) => Promise<void>,
      ) => {
        await check(tx);
        return { status: 'CANCELLED' };
      },
    );
  });
  afterEach(() => jest.restoreAllMocks());
  it('defaults to denied admission before database access', async () => {
    const denied = new MarketplaceLoginReferenceService(
      db,
      new MarketplaceLoginReferenceAuthority(),
      recovery,
    );
    for (const action of ['lookup', 'logout'] as const)
      await expect(denied[action]({}, attemptId)).rejects.toMatchObject({
        response: { code: 'AUTH_UNAVAILABLE' },
      });
    expect(transaction).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });
  it('returns only metadata after current disclosure permission, distinct from history', async () => {
    await expect(service.lookup({}, attemptId)).resolves.toEqual({
      attemptId,
      attemptState: 'COMMITTED',
      session: { sessionId, expiresAt: now, validity: 'VALID' },
    });
    expect(permission).toHaveBeenCalledWith(binding, 'READ_LOGIN_OUTCOME', tx);
    expect(permission.mock.invocationCallOrder[0]).toBeLessThan(
      query.mock.invocationCallOrder[3],
    );
  });
  it('supports metadata without credentials for an authorized admitted operation', async () => {
    find.mockResolvedValue(null);
    query
      .mockReset()
      .mockResolvedValueOnce([{ id: attemptId }])
      .mockResolvedValueOnce([
        {
          state: 'ADMITTED',
          sessionId: null,
          expiresAt: null,
          audience: null,
          valid: false,
        },
      ]);
    await expect(service.lookup({}, attemptId)).resolves.toEqual({
      attemptId,
      attemptState: 'ADMITTED',
      session: null,
    });
  });
  it('conceals missing and different-context references as unresolved', async () => {
    query.mockReset().mockResolvedValueOnce([]);
    await expect(service.lookup({}, attemptId)).rejects.toMatchObject({
      response: { code: 'LOGIN_REFERENCE_UNRESOLVED' },
    });
    expect(permission).not.toHaveBeenCalled();
  });
  it.each(['COMMITTED', 'ADMITTED'])(
    'denies inconsistent %s associations',
    async (state) => {
      query
        .mockReset()
        .mockResolvedValueOnce([{ id: attemptId }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(
          {
            COMMITTED: [
              { state, sessionId: null, expiresAt: null, audience: null },
            ],
            ADMITTED: [
              { state, sessionId, expiresAt: now, audience: 'MARKETPLACE' },
            ],
          }[state],
        );
      await expect(service.lookup({}, attemptId)).rejects.toMatchObject({
        response: { code: 'AUTH_UNAVAILABLE' },
      });
    },
  );
  it('rejects malformed or redirected authority references', async () => {
    resolve.mockResolvedValue({ ...binding, attemptId: sessionId });
    await expect(service.lookup({}, attemptId)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(transaction).not.toHaveBeenCalled();
  });
  it('preserves grant denial after locks without disclosing metadata', async () => {
    permission.mockRejectedValue(new ForbiddenException());
    await expect(service.lookup({}, attemptId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('uses the existing cancellation mechanism with immutable binding and current action permission', async () => {
    await expect(service.logout({}, attemptId)).resolves.toEqual({
      attemptId,
      status: 'AUTH_ATTEMPT_CANCELLED',
    });
    expect(cancel).toHaveBeenCalledWith(
      binding,
      attemptId,
      expect.any(Function),
    );
    expect(Object.isFrozen((cancel.mock.calls as unknown[][])[0][0])).toBe(
      true,
    );
    expect(permission).toHaveBeenCalledWith(binding, 'CANCEL_LOGIN', tx);
  });
  it('preserves cancellation permission denial', async () => {
    permission.mockRejectedValue(new ForbiddenException());
    await expect(service.logout({}, attemptId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('maps cancellation missing references to the same safe unresolved outcome', async () => {
    cancel.mockRejectedValue(new ConflictException('synthetic'));
    await expect(service.logout({}, attemptId)).rejects.toMatchObject({
      response: { code: 'LOGIN_REFERENCE_UNRESOLVED' },
    });
  });
  it('does not retry or report logout success after an uncertain commit', async () => {
    cancel.mockRejectedValue(
      new Error('synthetic commit acknowledgement failure'),
    );
    await expect(service.logout({}, attemptId)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
