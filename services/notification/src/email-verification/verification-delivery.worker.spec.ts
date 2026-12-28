import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { VerificationDelivery } from './verification-delivery';
import { VerificationDeliveryRepository } from './verification-delivery.repository';
import { VerificationDeliveryWorker } from './verification-delivery.worker';
import { VerificationPayloadCrypto } from './verification-payload.crypto';

describe('VerificationDeliveryWorker', () => {
  const notificationId = 'abcdef00-0000-4000-8000-000000000001';
  const claimId = 'abcdef00-0000-4000-8000-000000000002';
  const callerId = 'auth-service';

  const encryption = new VerificationPayloadCrypto(
    'test-encryption',
    new Map([['test-encryption', Buffer.alloc(32, 1)]]),
  );

  const recipientEmail = 'synthetic@example.test';
  const verificationUrl =
    'https://marketplace.example.test/verify-email#synthetic-token';

  const repository = {
    recoverUnavailable:
      jest.fn<VerificationDeliveryRepository['recoverUnavailable']>(),
    deleteExpiredMetadata:
      jest.fn<VerificationDeliveryRepository['deleteExpiredMetadata']>(),
    claimNext: jest.fn<VerificationDeliveryRepository['claimNext']>(),
    recordResult: jest.fn<VerificationDeliveryRepository['recordResult']>(),
    canDispatch: jest.fn<VerificationDeliveryRepository['canDispatch']>(),
  };

  const delivery = {
    send: jest.fn<VerificationDelivery['send']>(),
  };

  function notification(id = notificationId, ownedClaim = claimId) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 60_000);
    const encrypted = encryption.encrypt(
      JSON.stringify({ recipientEmail, verificationUrl }),
      { notificationId: id, callerId },
    );
    return {
      id,
      callerId,
      requestId: 'abcdef00-0000-4000-8000-000000000003',
      fingerprint: 'a'.repeat(64),
      fingerprintKeyId: 'test-fingerprint',
      templateId: 'email-verification-v1',
      status: 'SENDING' as const,
      deliveryOutcome: 'NOT_SENT' as const,
      expiresAt,
      sendBefore: new Date(expiresAt.getTime() - 120_000),
      metadataDeleteAfter: new Date(
        expiresAt.getTime() + 7 * 24 * 60 * 60 * 1_000,
      ),
      attempts: 1,
      nextAttemptAt: now,
      cancellationRequested: false,
      claimId: ownedClaim,
      claimExpiresAt: new Date(now.getTime() + 60_000),
      providerReference: null,
      createdAt: now,
      updatedAt: now,
      payload: {
        notificationId: id,
        ...encrypted,
        ciphertext: Buffer.from(encrypted.ciphertext),
        nonce: Buffer.from(encrypted.nonce),
        authenticationTag: Buffer.from(encrypted.authenticationTag),
      },
    };
  }

  function worker() {
    return new VerificationDeliveryWorker(
      repository as unknown as VerificationDeliveryRepository,
      encryption,
      delivery,
    );
  }

  beforeEach(() => {
    jest.resetAllMocks();
    repository.canDispatch.mockResolvedValue(true);
    repository.recoverUnavailable.mockResolvedValue(0);
    repository.deleteExpiredMetadata.mockResolvedValue(0);
    repository.claimNext.mockResolvedValue(notification());
    repository.recordResult.mockResolvedValue(true);
    delivery.send.mockResolvedValue({
      outcome: 'ACCEPTED',
      providerReference: 'local-simulation:test',
    });
  });

  it('does nothing when no notification is available', async () => {
    repository.claimNext.mockResolvedValue(null);

    expect(await worker().runOnce()).toBe('IDLE');
    expect(delivery.send).not.toHaveBeenCalled();
    expect(repository.recordResult).not.toHaveBeenCalled();
  });

  it('decrypts the payload and records successful delivery', async () => {
    expect(await worker().runOnce()).toBe('RECORDED');

    expect(delivery.send).toHaveBeenCalledWith({
      notificationId,
      recipientEmail,
      verificationUrl,
      expiresAt: expect.any(Date),
    });

    expect(repository.recordResult).toHaveBeenCalledWith(
      notificationId,
      claimId,
      {
        outcome: 'ACCEPTED',
        providerReference: 'local-simulation:test',
      },
    );
  });

  it('records definite retryable provider failures', async () => {
    delivery.send.mockResolvedValue({
      outcome: 'NOT_SENT',
      retryable: true,
    });

    expect(await worker().runOnce()).toBe('RECORDED');

    expect(repository.recordResult).toHaveBeenCalledWith(
      notificationId,
      claimId,
      { outcome: 'NOT_SENT', retryable: true },
    );
  });

  it('treats a thrown provider error as uncertain delivery', async () => {
    delivery.send.mockRejectedValue(new Error('Synthetic provider failure'));

    expect(await worker().runOnce()).toBe('RECORDED');

    expect(repository.recordResult).toHaveBeenCalledWith(
      notificationId,
      claimId,
      { outcome: 'MAY_HAVE_BEEN_SENT' },
    );
  });

  it('does not call the provider when decryption fails', async () => {
    const claimed = notification();
    claimed.payload.authenticationTag = Buffer.alloc(16);

    repository.claimNext.mockResolvedValue(claimed);

    expect(await worker().runOnce()).toBe('RECORDED');
    expect(delivery.send).not.toHaveBeenCalled();
    expect(repository.recordResult).toHaveBeenCalledWith(
      notificationId,
      claimId,
      { outcome: 'NOT_SENT', retryable: true },
    );
  });

  it('does not send after the delivery cutoff', async () => {
    repository.claimNext.mockResolvedValue({
      ...notification(),
      sendBefore: new Date(Date.now() - 1_000),
    });

    expect(await worker().runOnce()).toBe('RECORDED');
    expect(delivery.send).not.toHaveBeenCalled();
    expect(repository.recordResult).toHaveBeenCalledWith(
      notificationId,
      claimId,
      { outcome: 'NOT_SENT', retryable: false },
    );
  });

  it('does not send using an expired claim', async () => {
    repository.claimNext.mockResolvedValue({
      ...notification(),
      claimExpiresAt: new Date(Date.now() - 1_000),
    });

    expect(await worker().runOnce()).toBe('CLAIM_LOST');
    expect(delivery.send).not.toHaveBeenCalled();
    expect(repository.recordResult).not.toHaveBeenCalled();
  });

  it('reports loss of claim ownership after delivery', async () => {
    repository.recordResult.mockResolvedValue(false);

    expect(await worker().runOnce()).toBe('CLAIM_LOST');
    expect(delivery.send).toHaveBeenCalledTimes(1);
  });

  it('propagates a database failure after sending without recording again', async () => {
    repository.recordResult.mockRejectedValue(
      new Error('Synthetic database failure'),
    );

    await expect(worker().runOnce()).rejects.toThrow(
      'Synthetic database failure',
    );

    expect(delivery.send).toHaveBeenCalledTimes(1);
    expect(repository.recordResult).toHaveBeenCalledTimes(1);
  });

  it('propagates recovery failure without sending', async () => {
    repository.recoverUnavailable.mockRejectedValue(
      new Error('Synthetic recovery failure'),
    );

    await expect(worker().runOnce()).rejects.toThrow(
      'Synthetic recovery failure',
    );

    expect(repository.claimNext).not.toHaveBeenCalled();
    expect(delivery.send).not.toHaveBeenCalled();
  });
  it('runs retention cleanup before claiming another notification', async () => {
    const order: string[] = [];

    repository.recoverUnavailable.mockImplementation(() => {
      order.push('recover');
      return Promise.resolve(0);
    });

    repository.deleteExpiredMetadata.mockImplementation(() => {
      order.push('cleanup');
      return Promise.resolve(0);
    });

    repository.claimNext.mockImplementation(() => {
      order.push('claim');
      return Promise.resolve(null);
    });

    expect(await worker().runOnce()).toBe('IDLE');
    expect(order).toEqual(['recover', 'cleanup', 'claim']);
  });

  it('propagates retention cleanup failure without sending', async () => {
    repository.deleteExpiredMetadata.mockRejectedValue(
      new Error('Synthetic cleanup failure'),
    );

    await expect(worker().runOnce()).rejects.toThrow(
      'Synthetic cleanup failure',
    );

    expect(repository.claimNext).not.toHaveBeenCalled();
    expect(delivery.send).not.toHaveBeenCalled();
  });
  it('does not send when the database dispatch check denies it', async () => {
    repository.canDispatch.mockResolvedValue(false);

    expect(await worker().runOnce()).toBe('RECORDED');

    expect(repository.canDispatch).toHaveBeenCalledWith(
      notificationId,
      claimId,
    );
    expect(delivery.send).not.toHaveBeenCalled();
    expect(repository.recordResult).toHaveBeenCalledWith(
      notificationId,
      claimId,
      { outcome: 'NOT_SENT', retryable: false },
    );
  });

  it('does not send when the database dispatch check fails', async () => {
    repository.canDispatch.mockRejectedValue(
      new Error('Synthetic dispatch check failure'),
    );

    await expect(worker().runOnce()).rejects.toThrow(
      'Synthetic dispatch check failure',
    );

    expect(delivery.send).not.toHaveBeenCalled();
    expect(repository.recordResult).not.toHaveBeenCalled();
  });

  it('bounds an unresponsive provider and ignores late acceptance without resending', async () => {
    jest.useFakeTimers();
    try {
      let accept!: (
        result: Awaited<ReturnType<VerificationDelivery['send']>>,
      ) => void;
      delivery.send.mockImplementation(
        () =>
          new Promise((resolve) => {
            accept = resolve;
          }),
      );
      const running = worker().runOnce();
      await jest.advanceTimersByTimeAsync(9_999);
      expect(delivery.send).toHaveBeenCalledTimes(1);
      expect(repository.recordResult).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(await running).toBe('RECORDED');
      expect(repository.recordResult).toHaveBeenCalledWith(
        notificationId,
        claimId,
        { outcome: 'MAY_HAVE_BEEN_SENT' },
      );
      accept({ outcome: 'ACCEPTED', providerReference: 'late-fixture' });
      await jest.advanceTimersByTimeAsync(0);
      expect(repository.recordResult).toHaveBeenCalledTimes(1);
      expect(delivery.send).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    null,
    undefined,
    { outcome: 'NOT_SENT', retryable: 'true' },
    { outcome: 'ACCEPTED', providerReference: '' },
    { outcome: 'ACCEPTED', providerReference: 'unsafe\r\nreference' },
    {
      outcome: 'ACCEPTED',
      providerReference: 'fixture',
      recipientEmail,
      verificationUrl,
    },
    { outcome: 'UNRECOGNIZED' },
  ])(
    'quarantines malformed provider result case %# instead of retrying or reporting success',
    async (result) => {
      delivery.send.mockResolvedValue(
        result as Awaited<ReturnType<VerificationDelivery['send']>>,
      );
      expect(await worker().runOnce()).toBe('RECORDED');
      expect(repository.recordResult).toHaveBeenCalledWith(
        notificationId,
        claimId,
        { outcome: 'MAY_HAVE_BEEN_SENT' },
      );
    },
  );

  it('does not emit payload or provider error details to console', async () => {
    const logs = [
      jest.spyOn(console, 'info'),
      jest.spyOn(console, 'warn'),
      jest.spyOn(console, 'error'),
      jest.spyOn(console, 'log'),
    ];
    try {
      delivery.send.mockRejectedValue(
        new Error(
          `${recipientEmail} ${verificationUrl} Cookie: fixture-private`,
        ),
      );
      expect(await worker().runOnce()).toBe('RECORDED');
      for (const log of logs) expect(log).not.toHaveBeenCalled();
      expect(repository.recordResult).toHaveBeenCalledWith(
        notificationId,
        claimId,
        { outcome: 'MAY_HAVE_BEEN_SENT' },
      );
    } finally {
      for (const log of logs) log.mockRestore();
    }
  });

  it('reserves capacity before asynchronous maintenance or concurrent claims', async () => {
    let resume!: () => void;
    repository.recoverUnavailable.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          resume = () => resolve(0);
        }),
    );
    const instance = worker(),
      first = instance.runOnce();
    expect(await instance.runOnce()).toBe('IDLE');
    expect(repository.recoverUnavailable).toHaveBeenCalledTimes(1);
    expect(repository.claimNext).not.toHaveBeenCalled();
    resume();
    expect(await first).toBe('RECORDED');
    expect(repository.claimNext).toHaveBeenCalledTimes(1);
    expect(delivery.send).toHaveBeenCalledTimes(1);
  });

  it.each(['resolve', 'reject'] as const)(
    'keeps capacity after timeout until late %s, without another claim or overwritten outcome',
    async (late) => {
      jest.useFakeTimers();
      try {
        let resolve!: (
            result: Awaited<ReturnType<VerificationDelivery['send']>>,
          ) => void,
          reject!: (error: Error) => void;
        const held = new Promise<
          Awaited<ReturnType<VerificationDelivery['send']>>
        >((yes, no) => {
          resolve = yes;
          reject = no;
        });
        const nextId = 'abcdef00-0000-4000-8000-000000000004',
          nextClaim = 'abcdef00-0000-4000-8000-000000000005';
        repository.claimNext
          .mockReset()
          .mockResolvedValueOnce(notification())
          .mockResolvedValueOnce(notification(nextId, nextClaim))
          .mockResolvedValue(null);
        delivery.send
          .mockReset()
          .mockImplementationOnce(() => held)
          .mockResolvedValue({
            outcome: 'ACCEPTED',
            providerReference: 'next-fixture',
          });
        const instance = worker(),
          first = instance.runOnce();
        await jest.advanceTimersByTimeAsync(9999);
        expect(await instance.runOnce()).toBe('IDLE');
        expect(repository.claimNext).toHaveBeenCalledTimes(1);
        expect(repository.recordResult).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(await first).toBe('RECORDED');
        expect(repository.recordResult).toHaveBeenLastCalledWith(
          notificationId,
          claimId,
          { outcome: 'MAY_HAVE_BEEN_SENT' },
        );
        expect(
          await Promise.all([instance.runOnce(), instance.runOnce()]),
        ).toEqual(['IDLE', 'IDLE']);
        expect(repository.claimNext).toHaveBeenCalledTimes(1);
        expect(delivery.send).toHaveBeenCalledTimes(1);
        expect(repository.recoverUnavailable.mock.calls.length).toBeGreaterThan(
          1,
        );
        if (late === 'resolve')
          resolve({ outcome: 'ACCEPTED', providerReference: 'late-fixture' });
        else reject(new Error('Synthetic late rejection'));
        await jest.advanceTimersByTimeAsync(0);
        expect(repository.recordResult).toHaveBeenCalledTimes(1);
        expect(delivery.send).toHaveBeenCalledTimes(1);
        expect(await instance.runOnce()).toBe('RECORDED');
        expect(repository.recordResult).toHaveBeenLastCalledWith(
          nextId,
          nextClaim,
          { outcome: 'ACCEPTED', providerReference: 'next-fixture' },
        );
        expect(
          repository.recordResult.mock.calls.filter(
            (call) => call[0] === notificationId,
          ),
        ).toHaveLength(1);
        expect(await instance.runOnce()).toBe('IDLE');
        expect(delivery.send).toHaveBeenCalledTimes(2);
        expect(jest.getTimerCount()).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('releases the reservation after a claim failure', async () => {
    repository.claimNext
      .mockRejectedValueOnce(new Error('Synthetic claim failure'))
      .mockResolvedValue(null);
    const instance = worker();
    await expect(instance.runOnce()).rejects.toThrow('Synthetic claim failure');
    expect(await instance.runOnce()).toBe('IDLE');
    expect(repository.claimNext).toHaveBeenCalledTimes(2);
    expect(delivery.send).not.toHaveBeenCalled();
  });
});
