import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { AuthAdmissionCancellationService } from './auth-admission-cancellation.service';
import {
  AuthAdmissionFenceAuthority,
  AuthAdmissionFenceService,
} from './auth-admission-fence.service';

describe('isolated worker admission cancellation', () => {
  const binding = {
    callerIssuer: 'urn:test:bff',
    audience: 'MARKETPLACE' as const,
    contextBinding: 'original-context',
    namespaceId: '11111111-1111-4111-8111-111111111111',
    epoch: '22222222-2222-4222-8222-222222222222',
    attemptComponent: '33333333-3333-4333-8333-333333333333',
  };
  const resolve = jest.fn(),
    permission = jest.fn(),
    cancelForRecovery = jest.fn();
  const tx = {} as Prisma.TransactionClient;
  const cancellations = {
    cancelForRecovery,
  } as unknown as AuthAdmissionCancellationService;
  const authority = { resolve, requireCancellation: permission };
  const limits = { global: 100, perCaller: 10 };
  beforeEach(() => {
    jest.resetAllMocks();
    resolve.mockResolvedValue({ ...binding });
    cancelForRecovery.mockImplementation(
      async (
        _binding: unknown,
        check: (value: Prisma.TransactionClient) => Promise<void>,
      ) => {
        await check(tx);
        return { status: 'CANCELLED' };
      },
    );
  });
  it('defaults to unavailable without calling the cancellation writer', async () => {
    await expect(
      new AuthAdmissionFenceService(
        cancellations,
        new AuthAdmissionFenceAuthority(),
        limits,
      ).cancel({}),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(cancelForRecovery).not.toHaveBeenCalled();
  });
  it('uses immutable original scope and echoes admission cancellation, not attempt delivery', async () => {
    await expect(
      new AuthAdmissionFenceService(cancellations, authority, limits).cancel(
        {},
      ),
    ).resolves.toEqual({ ...binding, status: 'AUTH_ADMISSION_CANCELLED' });
    expect(permission).toHaveBeenCalledWith(binding, tx);
    const args = (cancelForRecovery.mock.calls as unknown[][])[0];
    expect(Object.isFrozen(args[0])).toBe(true);
    expect(Object.isFrozen(args[2])).toBe(true);
  });
  it('preserves current permission denial without reporting cancellation', async () => {
    permission.mockRejectedValue(new ForbiddenException());
    await expect(
      new AuthAdmissionFenceService(cancellations, authority, limits).cancel(
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('does not retry or claim cancellation after an uncertain outcome', async () => {
    cancelForRecovery.mockRejectedValue(
      new Error('synthetic uncertain commit'),
    );
    await expect(
      new AuthAdmissionFenceService(cancellations, authority, limits).cancel(
        {},
      ),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(cancelForRecovery).toHaveBeenCalledTimes(1);
  });
});
