import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { DatabaseService } from '../src/database.service';
import { VerificationDeliveryRepository } from '../src/email-verification/verification-delivery.repository';
import { VerificationNotificationRepository } from '../src/email-verification/verification-notification.repository';
import { VerificationPayloadCrypto } from '../src/email-verification/verification-payload.crypto';
import { VerificationRequestFingerprint } from '../src/email-verification/verification-request.fingerprint';
import {
  LocalVerificationDelivery,
  type VerificationDelivery,
} from '../src/email-verification/verification-delivery';
import { VerificationDeliveryWorker } from '../src/email-verification/verification-delivery.worker';

describe('Verification delivery repository with PostgreSQL', () => {
  let database: DatabaseService;
  let delivery: VerificationDeliveryRepository;
  let acceptance: VerificationNotificationRepository;

  const callerId = `delivery-test-${randomUUID()}`;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;

    if (
      !connectionString ||
      new URL(connectionString).pathname !== '/gigzlk_notification_test'
    ) {
      throw new Error(
        'Delivery integration tests require gigzlk_notification_test',
      );
    }

    database = new DatabaseService();
    await database.$connect();

    if ((await database.verificationNotification.count()) !== 0) {
      throw new Error(
        'Test notification database must be empty; no records were deleted',
      );
    }

    delivery = new VerificationDeliveryRepository(database);
    acceptance = new VerificationNotificationRepository(
      database,
      new VerificationPayloadCrypto(
        'test-encryption',
        new Map([['test-encryption', Buffer.alloc(32, 1)]]),
      ),
      new VerificationRequestFingerprint(
        'test-fingerprint',
        new Map([['test-fingerprint', Buffer.alloc(32, 2)]]),
      ),
      {
        origin: 'https://marketplace.example.test',
        pathname: '/verify-email',
      },
    );
  });

  afterAll(async () => {
    if (database) {
      await database.$disconnect();
    }
  });

  async function withNotification(
    run: (id: string) => Promise<void>,
  ): Promise<void> {
    const requestId = randomUUID();

    const accepted = await acceptance.accept(
      callerId,
      {
        requestId,
        recipientEmail: 'synthetic@example.test',
        verificationUrl:
          'https://marketplace.example.test/verify-email#synthetic-token',
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        templateId: 'email-verification-v1',
      },
      requestId,
    );

    const id = accepted.notification.notificationId;

    try {
      // Make this fixture due using the database clock. Host/container clock
      // skew must not turn an immediate claim-ownership test into a timing race.
      await database.$executeRaw`UPDATE "VerificationNotification" SET "nextAttemptAt"=statement_timestamp()-INTERVAL '1 second' WHERE "id"=${id}::uuid AND "status"='QUEUED'::"VerificationStatus"`;
      await run(id);
    } finally {
      await database.verificationNotification.deleteMany({
        where: { id },
      });
    }
  }

  async function claim(id: string) {
    const notification = await delivery.claimNext();

    if (!notification || notification.id !== id || !notification.claimId) {
      throw new Error('Expected notification with an exclusive claim');
    }

    return { notification, claimId: notification.claimId };
  }

  it('allows only one concurrent claim', async () => {
    await withNotification(async (id) => {
      const results = await Promise.all([
        delivery.claimNext(),
        delivery.claimNext(),
      ]);

      expect(results.filter((result) => result !== null)).toHaveLength(1);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
      });

      expect(stored.status).toBe('SENDING');
      expect(stored.attempts).toBe(1);
      expect(stored.claimId).not.toBeNull();
    });
  });

  it('requires claim ownership and deletes payload after acceptance', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      expect(
        await delivery.recordResult(id, randomUUID(), {
          outcome: 'ACCEPTED',
          providerReference: 'local-simulation:test',
        }),
      ).toBe(false);

      expect(
        await delivery.recordResult(id, owned.claimId, {
          outcome: 'ACCEPTED',
          providerReference: 'local-simulation:test',
        }),
      ).toBe(true);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('SENT');
      expect(stored.deliveryOutcome).toBe('ACCEPTED');
      expect(stored.claimId).toBeNull();
      expect(stored.claimExpiresAt).toBeNull();
      expect(stored.payload).toBeNull();
      expect(await delivery.claimNext()).toBeNull();
    });
  });

  it('schedules a definite failure for retry and retains its payload', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      expect(
        await delivery.recordResult(id, owned.claimId, {
          outcome: 'NOT_SENT',
          retryable: true,
        }),
      ).toBe(true);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('RETRY_WAIT');
      expect(stored.deliveryOutcome).toBe('NOT_SENT');
      expect(stored.nextAttemptAt.getTime()).toBeGreaterThan(
        owned.notification.updatedAt.getTime(),
      );
      expect(stored.payload).not.toBeNull();
      expect(stored.claimId).toBeNull();
    });
  });

  it('does not automatically retry an uncertain delivery', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'MAY_HAVE_BEEN_SENT',
      });

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('DELIVERY_UNKNOWN');
      expect(stored.deliveryOutcome).toBe('MAY_HAVE_BEEN_SENT');
      expect(stored.payload).not.toBeNull();
      expect(await delivery.claimNext()).toBeNull();
    });
  });

  it('recovers a crashed worker without allowing its stale result', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      await database.verificationNotification.update({
        where: { id },
        data: {
          claimExpiresAt: new Date(Date.now() - 60_000),
        },
      });

      expect(await delivery.recoverUnavailable()).toBe(1);

      expect(
        await delivery.recordResult(id, owned.claimId, {
          outcome: 'ACCEPTED',
          providerReference: 'local-simulation:stale',
        }),
      ).toBe(false);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
      });

      expect(stored.status).toBe('DELIVERY_UNKNOWN');
      expect(stored.deliveryOutcome).toBe('MAY_HAVE_BEEN_SENT');
      expect(stored.claimId).toBeNull();
      expect(await delivery.claimNext()).toBeNull();
    });
  });
  it('stops after the fifth definite failure and removes the payload', async () => {
    await withNotification(async (id) => {
      await database.verificationNotification.update({
        where: { id },
        data: { attempts: 4 },
      });

      const owned = await claim(id);

      expect(owned.notification.attempts).toBe(5);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'NOT_SENT',
        retryable: true,
      });

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('FAILED');
      expect(stored.deliveryOutcome).toBe('NOT_SENT');
      expect(stored.payload).toBeNull();
      expect(await delivery.claimNext()).toBeNull();
    });
  });

  it('stops immediately after a permanent failure', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'NOT_SENT',
        retryable: false,
      });

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('FAILED');
      expect(stored.attempts).toBe(1);
      expect(stored.payload).toBeNull();
    });
  });

  it('expires uncertain delivery without claiming it was not sent', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'MAY_HAVE_BEEN_SENT',
      });

      const expiresAt = new Date(Date.now() - 60_000);

      // Keep the database's cutoff and retention constraints consistent.
      await database.verificationNotification.update({
        where: { id },
        data: {
          expiresAt,
          sendBefore: new Date(expiresAt.getTime() - 120_000),
          metadataDeleteAfter: new Date(
            expiresAt.getTime() + 7 * 24 * 60 * 60 * 1_000,
          ),
        },
      });

      expect(await delivery.recoverUnavailable()).toBe(1);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('EXPIRED');
      expect(stored.deliveryOutcome).toBe('MAY_HAVE_BEEN_SENT');
      expect(stored.payload).toBeNull();
      expect(await delivery.claimNext()).toBeNull();
    });
  });
  it('processes an encrypted notification through the local worker', async () => {
    await withNotification(async (id) => {
      const worker = new VerificationDeliveryWorker(
        delivery,
        new VerificationPayloadCrypto(
          'test-encryption',
          new Map([['test-encryption', Buffer.alloc(32, 1)]]),
        ),
        new LocalVerificationDelivery(),
      );

      expect(await worker.runOnce()).toBe('RECORDED');

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('SENT');
      expect(stored.deliveryOutcome).toBe('ACCEPTED');
      expect(stored.providerReference).toBe(`local-simulation:${id}`);
      expect(stored.attempts).toBe(1);
      expect(stored.claimId).toBeNull();
      expect(stored.payload).toBeNull();

      expect(await worker.runOnce()).toBe('IDLE');
    });
  });
  it('records API cancellation intent, removes queued payload and lets worker settle status', async () => {
    await withNotification(async (id) => {
      expect(await delivery.cancel(callerId, id)).toBe(true);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('QUEUED');
      expect(stored.cancellationRequested).toBe(true);
      expect(stored.deliveryOutcome).toBe('NOT_SENT');
      expect(stored.payload).toBeNull();
      expect(await delivery.claimNext()).toBeNull();

      await delivery.recoverUnavailable();
      expect(
        (
          await database.verificationNotification.findUniqueOrThrow({
            where: { id },
          })
        ).status,
      ).toBe('CANCELLED');
      // Repeated cancellation remains safe.
      expect(await delivery.cancel(callerId, id)).toBe(true);
    });
  });

  it('does not allow another caller to cancel a notification', async () => {
    await withNotification(async (id) => {
      expect(await delivery.cancel('another-service', id)).toBe(false);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('QUEUED');
      expect(stored.cancellationRequested).toBe(false);
      expect(stored.payload).not.toBeNull();
    });
  });

  it('preserves accepted delivery when cancellation races with sending', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      expect(await delivery.cancel(callerId, id)).toBe(true);

      const pending = await database.verificationNotification.findUniqueOrThrow(
        {
          where: { id },
        },
      );

      expect(pending.status).toBe('SENDING');
      expect(pending.cancellationRequested).toBe(true);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'ACCEPTED',
        providerReference: 'local-simulation:accepted-before-cancellation',
      });

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('SENT');
      expect(stored.deliveryOutcome).toBe('ACCEPTED');
      expect(stored.cancellationRequested).toBe(true);
      expect(stored.payload).toBeNull();
    });
  });

  it('cancels an in-flight notification after a definite non-send result', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);
      await delivery.cancel(callerId, id);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'NOT_SENT',
        retryable: true,
      });

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
        include: { payload: true },
      });

      expect(stored.status).toBe('CANCELLED');
      expect(stored.deliveryOutcome).toBe('NOT_SENT');
      expect(stored.payload).toBeNull();
      expect(await delivery.claimNext()).toBeNull();
    });
  });

  it('does not turn uncertain delivery into confirmed cancellation', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      await delivery.recordResult(id, owned.claimId, {
        outcome: 'MAY_HAVE_BEEN_SENT',
      });

      await delivery.cancel(callerId, id);

      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
      });

      expect(stored.status).toBe('DELIVERY_UNKNOWN');
      expect(stored.deliveryOutcome).toBe('MAY_HAVE_BEEN_SENT');
      expect(stored.cancellationRequested).toBe(true);
      expect(await delivery.claimNext()).toBeNull();
    });
  });
  it('keeps terminal metadata during its retention period', async () => {
    await withNotification(async (id) => {
      await delivery.cancel(callerId, id);
      await delivery.recoverUnavailable();

      expect(await delivery.deleteExpiredMetadata()).toBe(0);

      const stored = await database.verificationNotification.findUnique({
        where: { id },
      });

      expect(stored?.status).toBe('CANCELLED');
    });
  });

  it('deletes terminal metadata after its retention period', async () => {
    await withNotification(async (id) => {
      await delivery.cancel(callerId, id);
      await delivery.recoverUnavailable();

      const expiresAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1_000);

      await database.verificationNotification.update({
        where: { id },
        data: {
          expiresAt,
          sendBefore: new Date(expiresAt.getTime() - 120_000),
          metadataDeleteAfter: new Date(
            expiresAt.getTime() + 7 * 24 * 60 * 60 * 1_000,
          ),
        },
      });

      expect(await delivery.deleteExpiredMetadata()).toBe(1);

      expect(
        await database.verificationNotification.findUnique({
          where: { id },
        }),
      ).toBeNull();

      expect(
        await database.verificationPayload.findUnique({
          where: { notificationId: id },
        }),
      ).toBeNull();
    });
  });

  it('requires recovery before deleting old active metadata', async () => {
    await withNotification(async (id) => {
      const expiresAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1_000);

      await database.verificationNotification.update({
        where: { id },
        data: {
          expiresAt,
          sendBefore: new Date(expiresAt.getTime() - 120_000),
          metadataDeleteAfter: new Date(
            expiresAt.getTime() + 7 * 24 * 60 * 60 * 1_000,
          ),
        },
      });

      expect(await delivery.deleteExpiredMetadata()).toBe(0);
      expect(await delivery.recoverUnavailable()).toBe(1);

      const recovered =
        await database.verificationNotification.findUniqueOrThrow({
          where: { id },
          include: { payload: true },
        });

      expect(recovered.status).toBe('EXPIRED');
      expect(recovered.payload).toBeNull();

      expect(await delivery.deleteExpiredMetadata()).toBe(1);
    });
  });
  it('denies dispatch after cancellation and for another claim', async () => {
    await withNotification(async (id) => {
      const owned = await claim(id);

      expect(await delivery.canDispatch(id, owned.claimId)).toBe(true);
      expect(await delivery.canDispatch(id, randomUUID())).toBe(false);

      await delivery.cancel(callerId, id);

      expect(await delivery.canDispatch(id, owned.claimId)).toBe(false);
    });
  });

  function workerWith(provider: VerificationDelivery) {
    return new VerificationDeliveryWorker(
      delivery,
      new VerificationPayloadCrypto(
        'test-encryption',
        new Map([['test-encryption', Buffer.alloc(32, 1)]]),
      ),
      provider,
    );
  }

  it('concurrent workers and an identical submission replay send only once', async () => {
    await withNotification(async (id) => {
      let sends = 0;
      const provider: VerificationDelivery = {
        send: () => {
          sends++;
          return Promise.resolve({
            outcome: 'ACCEPTED',
            providerReference: 'synthetic-boundary',
          });
        },
      };
      const results = await Promise.all([
        workerWith(provider).runOnce(),
        workerWith(provider).runOnce(),
      ]);
      expect(results.sort()).toEqual(['IDLE', 'RECORDED']);
      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
      });
      const replay = await acceptance.accept(
        callerId,
        {
          requestId: stored.requestId,
          recipientEmail: 'synthetic@example.test',
          verificationUrl:
            'https://marketplace.example.test/verify-email#synthetic-token',
          expiresAt: stored.expiresAt.toISOString(),
          templateId: 'email-verification-v1',
        },
        stored.requestId,
      );
      expect(replay.created).toBe(false);
      expect(replay.notification.notificationId).toBe(id);
      expect(await workerWith(provider).runOnce()).toBe('IDLE');
      expect(sends).toBe(1);
    });
  });

  it('runs all five definite failure attempts, then terminally fails without another send', async () => {
    await withNotification(async (id) => {
      let sends = 0;
      const worker = workerWith({
        send: () => {
          sends++;
          return Promise.resolve({ outcome: 'NOT_SENT', retryable: true });
        },
      });
      for (let attempt = 1; attempt <= 5; attempt++) {
        await database.$executeRaw`UPDATE "VerificationNotification" SET "nextAttemptAt"=clock_timestamp()-INTERVAL '1 second' WHERE "id"=${id}::uuid`;
        expect(await worker.runOnce()).toBe('RECORDED');
        const row = await database.verificationNotification.findUniqueOrThrow({
          where: { id },
          include: { payload: true },
        });
        expect(row.attempts).toBe(attempt);
        expect(row.status).toBe(attempt === 5 ? 'FAILED' : 'RETRY_WAIT');
        expect(row.payload === null).toBe(attempt === 5);
      }
      expect(await worker.runOnce()).toBe('IDLE');
      expect(sends).toBe(5);
    });
  });

  it('persists malformed provider results as uncertain, with no automatic retry or payload echo', async () => {
    await withNotification(async (id) => {
      let sends = 0;
      const worker = workerWith({
        send: () => {
          sends++;
          return Promise.resolve({
            outcome: 'ACCEPTED',
            providerReference: 'fixture',
            recipientEmail: 'synthetic@example.test',
            token: 'fixture-private-token',
          } as Awaited<ReturnType<VerificationDelivery['send']>>);
        },
      });
      expect(await worker.runOnce()).toBe('RECORDED');
      expect(await worker.runOnce()).toBe('IDLE');
      const stored = await database.verificationNotification.findUniqueOrThrow({
        where: { id },
      });
      expect(stored).toMatchObject({
        status: 'DELIVERY_UNKNOWN',
        deliveryOutcome: 'MAY_HAVE_BEEN_SENT',
        providerReference: null,
        attempts: 1,
      });
      expect(JSON.stringify(stored)).not.toContain('synthetic@example.test');
      expect(JSON.stringify(stored)).not.toContain('fixture-private-token');
      expect(sends).toBe(1);
    });
  });

  it('rolls back a failed result write and recovers uncertainty without another provider call', async () => {
    await withNotification(async (id) => {
      const name = `boundary_${randomUUID().replaceAll('-', '')}`;
      let sends = 0;
      const worker = workerWith({
        send: () => {
          sends++;
          return Promise.resolve({
            outcome: 'ACCEPTED',
            providerReference: 'synthetic-boundary',
          });
        },
      });
      await database.$executeRawUnsafe(
        `CREATE FUNCTION "${name}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."id"='${id}'::uuid AND NEW."status"='SENT' THEN RAISE EXCEPTION 'synthetic persistence failure'; END IF; RETURN NEW; END $$`,
      );
      try {
        await database.$executeRawUnsafe(
          `CREATE TRIGGER "${name}" BEFORE UPDATE ON "VerificationNotification" FOR EACH ROW EXECUTE FUNCTION "${name}"()`,
        );
        await expect(worker.runOnce()).rejects.toThrow();
        const row = await database.verificationNotification.findUniqueOrThrow({
          where: { id },
          include: { payload: true },
        });
        expect(row).toMatchObject({
          status: 'SENDING',
          deliveryOutcome: 'NOT_SENT',
          providerReference: null,
          attempts: 1,
        });
        expect(row.payload).not.toBeNull();
      } finally {
        await database.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS "${name}" ON "VerificationNotification"`,
        );
        await database.$executeRawUnsafe(`DROP FUNCTION "${name}"()`);
      }
      expect(await worker.runOnce()).toBe('IDLE');
      await database.$executeRaw`UPDATE "VerificationNotification" SET "claimExpiresAt"=clock_timestamp()-INTERVAL '1 second' WHERE "id"=${id}::uuid`;
      expect(await worker.runOnce()).toBe('IDLE');
      expect(
        await database.verificationNotification.findUniqueOrThrow({
          where: { id },
        }),
      ).toMatchObject({
        status: 'DELIVERY_UNKNOWN',
        deliveryOutcome: 'MAY_HAVE_BEEN_SENT',
        attempts: 1,
      });
      expect(sends).toBe(1);
    });
  });

  it('reserves one worker before a real PostgreSQL claim under concurrent runOnce calls', async () => {
    await withNotification(async (firstId) =>
      withNotification(async (nextId) => {
        await database.$executeRaw`UPDATE "VerificationNotification" SET "createdAt"=clock_timestamp()-INTERVAL '2 seconds' WHERE id=${firstId}::uuid`;
        let enter!: () => void, resume!: () => void;
        const entered = new Promise<void>((resolve) => {
            enter = resolve;
          }),
          held = new Promise<void>((resolve) => {
            resume = resolve;
          });
        const original = delivery.claimNext.bind(delivery);
        const claim = jest
          .spyOn(delivery, 'claimNext')
          .mockImplementationOnce(async () => {
            enter();
            await held;
            return original();
          });
        const sent: string[] = [];
        const instance = workerWith({
          send(input) {
            sent.push(input.notificationId);
            return Promise.resolve({
              outcome: 'ACCEPTED',
              providerReference: 'synthetic-capacity',
            });
          },
        });
        const first = instance.runOnce();
        try {
          await entered;
          expect(
            await Promise.all([instance.runOnce(), instance.runOnce()]),
          ).toEqual(['IDLE', 'IDLE']);
          expect(claim).toHaveBeenCalledTimes(1);
          expect(
            await database.verificationNotification.findUniqueOrThrow({
              where: { id: nextId },
            }),
          ).toMatchObject({ status: 'QUEUED', attempts: 0, claimId: null });
          resume();
          expect(await first).toBe('RECORDED');
          expect(sent).toEqual([firstId]);
          expect(await instance.runOnce()).toBe('RECORDED');
          expect(sent).toEqual([firstId, nextId]);
        } finally {
          resume();
          await first.catch(() => {});
          claim.mockRestore();
        }
      }),
    );
  });

  it.each(['resolve', 'reject'] as const)(
    'retains timed-out capacity until late %s, leaving the next PostgreSQL job untouched',
    async (late) => {
      await withNotification(async (firstId) =>
        withNotification(async (nextId) => {
          await database.$executeRaw`UPDATE "VerificationNotification" SET "createdAt"=clock_timestamp()-INTERVAL '2 seconds' WHERE id=${firstId}::uuid`;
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
          const sent: string[] = [];
          const instance = workerWith({
            send(input) {
              sent.push(input.notificationId);
              return input.notificationId === firstId
                ? held
                : Promise.resolve({
                    outcome: 'ACCEPTED',
                    providerReference: 'synthetic-next',
                  });
            },
          });
          const first = instance.runOnce();
          try {
            expect(await first).toBe('RECORDED'); // Exercise the real ten-second boundary, not a replacement timeout.
            const original =
              await database.verificationNotification.findUniqueOrThrow({
                where: { id: firstId },
              });
            expect(original).toMatchObject({
              status: 'DELIVERY_UNKNOWN',
              deliveryOutcome: 'MAY_HAVE_BEEN_SENT',
              attempts: 1,
              claimId: null,
              providerReference: null,
            });
            expect(
              await Promise.all([instance.runOnce(), instance.runOnce()]),
            ).toEqual(['IDLE', 'IDLE']);
            expect(
              await database.verificationNotification.findUniqueOrThrow({
                where: { id: nextId },
              }),
            ).toMatchObject({ status: 'QUEUED', attempts: 0, claimId: null });
            expect(
              await database.verificationPayload.findUnique({
                where: { notificationId: nextId },
              }),
            ).not.toBeNull();
            expect(sent).toEqual([firstId]);
            if (late === 'resolve')
              resolve({
                outcome: 'ACCEPTED',
                providerReference: 'synthetic-late',
              });
            else reject(new Error('Synthetic late provider rejection'));
            await new Promise<void>((done) => setImmediate(done));
            expect(
              await database.verificationNotification.findUniqueOrThrow({
                where: { id: firstId },
              }),
            ).toEqual(original);
            expect(sent).toEqual([firstId]);
            expect(await instance.runOnce()).toBe('RECORDED');
            expect(
              await database.verificationNotification.findUniqueOrThrow({
                where: { id: nextId },
              }),
            ).toMatchObject({
              status: 'SENT',
              deliveryOutcome: 'ACCEPTED',
              attempts: 1,
            });
            expect(
              await database.verificationNotification.findUniqueOrThrow({
                where: { id: firstId },
              }),
            ).toEqual(original);
            expect(await instance.runOnce()).toBe('IDLE');
            expect(sent).toEqual([firstId, nextId]);
          } finally {
            resolve({ outcome: 'MAY_HAVE_BEEN_SENT' });
            await first.catch(() => {});
          }
        }),
      );
    },
    30000,
  );
});
