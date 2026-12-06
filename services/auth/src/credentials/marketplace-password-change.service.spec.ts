import { ForbiddenException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { DatabaseService } from '../database.service';
import * as control from '../sessions/auth-admission-lock';
import {
  MarketplacePasswordChangeAuthority,
  MarketplacePasswordChangeService,
} from './marketplace-password-change.service';

describe('internal Marketplace password change', () => {
  const actualArgon2 = jest.requireActual<typeof import('argon2')>('argon2');
  const binding = {
    accountId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222',
    credentialVersion: 1,
    marketplaceAuthGeneration: 1,
  };
  const now = new Date('2026-12-06T12:00:00Z');
  const proof = Symbol('independently verified proof');
  const password = '  a new test password  ';
  const query = jest.fn(),
    resolve = jest.fn(),
    permission = jest.fn();
  const tx = { $queryRaw: query };
  const transaction = jest.fn(
    async (run: (value: typeof tx) => Promise<unknown>) => run(tx),
  );
  const db = {
    client: { $transaction: transaction },
  } as unknown as DatabaseService;
  const authority = {
    resolve,
    requireCurrentPermission: permission,
  } as MarketplacePasswordChangeAuthority;
  const service = new MarketplacePasswordChangeService(db, authority);

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .spyOn(actualArgon2, 'hash')
      .mockResolvedValue('$argon2id$synthetic-hash');
    jest.spyOn(control, 'lockAdmissionControl').mockReset().mockResolvedValue({
      epoch: 'test',
      activeHour: 1n,
      closedThroughHour: 0n,
      now,
    });
    resolve.mockReset().mockResolvedValue({ ...binding });
    permission.mockReset().mockResolvedValue(undefined);
    transaction.mockReset().mockImplementation(async (run) => run(tx));
    query
      .mockReset()
      .mockResolvedValueOnce([
        {
          id: binding.accountId,
          credentialVersion: 1,
          marketplaceAuthGeneration: 1,
        },
      ])
      .mockResolvedValueOnce([
        { id: binding.sessionId, audience: 'MARKETPLACE' },
      ])
      .mockResolvedValueOnce([{ changedAt: now, revokedSessions: 2 }]);
  });
  afterEach(() => jest.restoreAllMocks());

  it('hashes the exact password before locks, then checks current permission before the atomic write', async () => {
    await expect(service.change(proof, password)).resolves.toEqual({
      status: 'PASSWORD_CHANGED',
      changedAt: now,
      revokedSessions: 2,
    });
    expect(resolve).toHaveBeenCalledWith(proof);
    expect(argon2.hash).toHaveBeenCalledWith(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    expect(jest.mocked(argon2.hash).mock.invocationCallOrder[0]).toBeLessThan(
      transaction.mock.invocationCallOrder[0],
    );
    expect(
      jest.mocked(control.lockAdmissionControl).mock.invocationCallOrder[0],
    ).toBeLessThan(query.mock.invocationCallOrder[0]);
    expect(permission).toHaveBeenCalledWith(binding, tx);
    expect(permission.mock.invocationCallOrder[0]).toBeLessThan(
      query.mock.invocationCallOrder[2],
    );
  });

  it('default identity/current-permission ports deny', async () => {
    const denied = new MarketplacePasswordChangeAuthority();
    await expect(
      new MarketplacePasswordChangeService(db, denied).change(proof, password),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    await expect(
      denied.requireCurrentPermission(binding, tx as never),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(argon2.hash).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    1,
    {},
    '',
    'a'.repeat(14),
    'a'.repeat(129),
    'a'.repeat(100000),
    '\ud800' + 'a'.repeat(20),
  ])(
    'rejects invalid new passwords without authentication/hashing %#',
    async (value) => {
      await expect(service.change(proof, value)).rejects.toMatchObject({
        response: { code: 'INVALID_NEW_PASSWORD' },
      });
      expect(resolve).not.toHaveBeenCalled();
      expect(argon2.hash).not.toHaveBeenCalled();
    },
  );

  it.each(['a'.repeat(15), 'a'.repeat(128), '🙂'.repeat(15), '🙂'.repeat(128)])(
    'accepts registration character boundaries %#',
    async (value) => {
      await expect(service.change(proof, value)).resolves.toMatchObject({
        status: 'PASSWORD_CHANGED',
      });
      expect(argon2.hash).toHaveBeenCalledWith(value, expect.any(Object));
    },
  );

  it.each([
    null,
    {},
    { ...binding, credentialVersion: 0 },
    { ...binding, marketplaceAuthGeneration: undefined },
    { ...binding, sessionId: 'bad' },
  ])('rejects malformed authority snapshots %#', async (value) => {
    resolve.mockResolvedValue(value);
    await expect(service.change(proof, password)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(argon2.hash).not.toHaveBeenCalled();
  });

  it('keeps entropy/hash-provider errors generic and opens no transaction', async () => {
    jest
      .mocked(argon2.hash)
      .mockRejectedValue(new Error('private password diagnostic'));
    await expect(service.change(proof, password)).rejects.toMatchObject({
      response: {
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      },
    });
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    { credentialVersion: 2, marketplaceAuthGeneration: 1 },
    { credentialVersion: 1, marketplaceAuthGeneration: 2 },
  ])('rejects stale proof without mutation %#', async (values) => {
    query
      .mockReset()
      .mockResolvedValueOnce([{ id: binding.accountId, ...values }]);
    await expect(service.change(proof, password)).rejects.toMatchObject({
      response: { code: 'PASSWORD_CHANGE_PROOF_INVALID' },
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(permission).not.toHaveBeenCalled();
  });

  it('does not invent cross-audience policy for future sessions', async () => {
    query
      .mockReset()
      .mockResolvedValueOnce([
        {
          id: binding.accountId,
          credentialVersion: 1,
          marketplaceAuthGeneration: 1,
        },
      ])
      .mockResolvedValueOnce([{ id: binding.sessionId, audience: 'ADMIN' }]);
    await expect(service.change(proof, password)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
    expect(permission).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('denies before mutation if the current action grant is lost', async () => {
    permission.mockRejectedValue(new ForbiddenException());
    await expect(service.change(proof, password)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('reports uncertainty without success after a lost commit acknowledgement', async () => {
    transaction.mockImplementation(async (run) => {
      await run(tx);
      throw new Error('uncertain commit');
    });
    await expect(service.change(proof, password)).rejects.toMatchObject({
      response: { code: 'AUTH_UNAVAILABLE' },
    });
  });
});
