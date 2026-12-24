import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '../src/generated/prisma/client';
import { DatabaseService } from '../src/database.service';
import { VerificationNotificationRepository } from '../src/email-verification/verification-notification.repository';
import { VerificationDeliveryRepository } from '../src/email-verification/verification-delivery.repository';
import { VerificationPayloadCrypto } from '../src/email-verification/verification-payload.crypto';
import { VerificationRequestFingerprint } from '../src/email-verification/verification-request.fingerprint';

describe('Notification UTC sessions against the database default timezone', () => {
  let database: DatabaseService;
  const originalUrl = process.env.DATABASE_URL;
  const caller = 'timezone-' + randomUUID();
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/gigzlk_notification_test'
    )
      throw Error('Requires isolated Notification test database');
    // This control intentionally uses the unmodified URL: no SET TIME ZONE here.
    const control = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: url.href },
        { schema: url.searchParams.get('schema') ?? 'public' },
      ),
    });
    try {
      const rows = await control.$queryRaw<
        Array<{ zone: string }>
      >`SELECT current_setting('TimeZone') AS zone`;
      if (process.env.NOTIFICATION_TEST_DATABASE_TIMEZONE)
        expect(rows[0].zone).toBe(
          process.env.NOTIFICATION_TEST_DATABASE_TIMEZONE,
        );
    } finally {
      await control.$disconnect();
    }
    // Also retain a non-UTC regression when CI's database default happens to be UTC.
    url.searchParams.set(
      'options',
      `${url.searchParams.get('options') ?? ''} -c TimeZone=Asia/Colombo`.trim(),
    );
    process.env.DATABASE_URL = url.href;
    database = new DatabaseService();
    await database.$connect();
  });
  afterAll(async () => {
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
    if (database) {
      await database.verificationNotification.deleteMany({
        where: { callerId: caller },
      });
      await database.$disconnect();
    }
  });
  it('initializes every pooled connection in UTC while retaining schema isolation and exact Date instants', async () => {
    const instant = '2026-12-24T12:34:56.789Z';
    const sessions = await Promise.all(
      Array.from({ length: 4 }, () =>
        database.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<
            Array<{ zone: string; schema: string; instant: Date; pid: number }>
          >`SELECT current_setting('TimeZone') AS zone,current_schema() AS schema,${instant}::timestamptz AS instant,pg_backend_pid() AS pid`;
          await tx.$queryRaw`SELECT 1 FROM pg_sleep(0.1)`;
          return rows[0];
        }),
      ),
    );
    expect(new Set(sessions.map((s) => s.pid)).size).toBeGreaterThan(1);
    for (const row of sessions) {
      expect(row.zone).toBe('UTC');
      expect(row.schema).toBe(
        new URL(process.env.DATABASE_URL!).searchParams.get('schema') ??
          'public',
      );
      expect(row.instant.toISOString()).toBe(instant);
    }
  });
  it('preserves stored expiry/cutoff/retention Dates and future retry/active or expired claim behavior', async () => {
    const repo = new VerificationNotificationRepository(
      database,
      new VerificationPayloadCrypto(
        'fixture',
        new Map([['fixture', Buffer.alloc(32, 1)]]),
      ),
      new VerificationRequestFingerprint(
        'fixture',
        new Map([['fixture', Buffer.alloc(32, 2)]]),
      ),
      { origin: 'https://example.test', pathname: '/verify-email' },
    );
    const requestId = randomUUID(),
      expiry = new Date(Date.now() + 1800000);
    const input = {
      requestId,
      recipientEmail: 'synthetic@example.test',
      verificationUrl: 'https://example.test/verify-email#fixture',
      expiresAt: expiry.toISOString(),
      templateId: 'email-verification-v1',
    };
    const accepted = await repo.accept(caller, input, requestId),
      id = accepted.notification.notificationId;
    const stored = await database.verificationNotification.findUniqueOrThrow({
      where: { id },
    });
    expect(stored.expiresAt.getTime()).toBe(expiry.getTime());
    expect(stored.sendBefore.getTime()).toBe(expiry.getTime() - 120000);
    expect(stored.metadataDeleteAfter.getTime()).toBe(
      expiry.getTime() + 7 * 86400000,
    );
    const delivery = new VerificationDeliveryRepository(database);
    await database.$executeRaw`UPDATE "VerificationNotification" SET "nextAttemptAt"=clock_timestamp()+INTERVAL '1 hour' WHERE id=${id}::uuid`;
    expect(await delivery.claimNext()).toBeNull();
    await database.$executeRaw`UPDATE "VerificationNotification" SET "nextAttemptAt"=clock_timestamp()-INTERVAL '1 second' WHERE id=${id}::uuid`;
    const claim = await delivery.claimNext();
    expect(claim?.id).toBe(id);
    expect(claim?.claimExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(claim?.claimExpiresAt!.getTime()).toBeLessThanOrEqual(
      Date.now() + 61000,
    );
    expect(await delivery.canDispatch(id, claim!.claimId!)).toBe(true);
    await database.$executeRaw`UPDATE "VerificationNotification" SET "claimExpiresAt"=clock_timestamp()-INTERVAL '1 second' WHERE id=${id}::uuid`;
    expect(await delivery.canDispatch(id, claim!.claimId!)).toBe(false);
    expect(
      await delivery.recordResult(id, claim!.claimId!, {
        outcome: 'ACCEPTED',
        providerReference: 'synthetic',
      }),
    ).toBe(false);
    await delivery.recoverUnavailable();
    expect(
      (
        await database.verificationNotification.findUniqueOrThrow({
          where: { id },
        })
      ).status,
    ).toBe('DELIVERY_UNKNOWN');
    const expired = {
      ...input,
      requestId: randomUUID(),
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    };
    await expect(
      repo.accept(caller, expired, expired.requestId),
    ).rejects.toThrow();
  });
});
