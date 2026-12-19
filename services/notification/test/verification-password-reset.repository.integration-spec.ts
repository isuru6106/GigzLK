import { phase3NotificationAuth } from '../src/email-verification/phase3-composition';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DatabaseService } from '../src/database.service';
import { NotificationInternalController } from '../src/email-verification/notification-internal.controller';
import { NotificationInternalService } from '../src/email-verification/notification-internal.service';
import { NotificationServiceAuth } from '../src/email-verification/notification-service-auth';
import { VerificationNotificationRepository } from '../src/email-verification/verification-notification.repository';
import { VerificationDeliveryRepository } from '../src/email-verification/verification-delivery.repository';
import { VerificationPayloadCrypto } from '../src/email-verification/verification-payload.crypto';
import { VerificationRequestFingerprint } from '../src/email-verification/verification-request.fingerprint';
import { VerificationDeliveryWorker } from '../src/email-verification/verification-delivery.worker';

describe('reset notification HTTP and PostgreSQL recovery (synthetic service authority)', () => {
  let app: INestApplication,
    db: DatabaseService,
    repo: VerificationNotificationRepository,
    delivery: VerificationDeliveryRepository;
  const metadata = (response: { body: unknown }) =>
    response.body as Record<string, unknown>;
  const caller = 'reset-fixture-' + randomUUID(),
    foreign = 'foreign-' + randomUUID(),
    base = '/internal/v1/notifications';
  const crypto = new VerificationPayloadCrypto(
    'fixture',
    new Map([['fixture', Buffer.alloc(32, 3)]]),
  );
  const input = () => ({
    requestId: randomUUID(),
    recipientEmail: 'synthetic@example.test',
    resetUrl: 'https://example.test/reset-password#synthetic',
    expiresAt: new Date(Date.now() + 1800000).toISOString(),
    templateId: 'password-reset-v1',
  });
  const admission = phase3NotificationAuth(
    {
      NODE_ENV: 'test',
      NOTIFICATION_ACCEPTING_COMPOSITION: 'true',
      NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
      NOTIFICATION_INTERNAL_API_ENABLED: 'true',
    },
    {
      admit(proof, operation) {
        if (
          !['Bearer fixture', 'Bearer foreign', 'Bearer reader'].includes(proof)
        )
          return Promise.reject(new UnauthorizedException());
        if (proof === 'Bearer reader' && operation !== 'READ_NOTIFICATION')
          return Promise.reject(new ForbiddenException());
        return Promise.resolve({
          callerId: proof === 'Bearer foreign' ? foreign : caller,
          registrationRevision: 'fixture-registration-v1',
          expiresAt: Date.now() + 30000,
        });
      },
      async current() {},
    },
  );
  beforeAll(async () => {
    if (
      new URL(process.env.DATABASE_URL!).pathname !==
      '/gigzlk_notification_test'
    )
      throw Error('Dedicated test DB required');
    db = new DatabaseService();
    await db.$connect();
    repo = new VerificationNotificationRepository(
      db,
      crypto,
      new VerificationRequestFingerprint(
        'fixture',
        new Map([['fixture', Buffer.alloc(32, 4)]]),
      ),
      { origin: 'https://example.test', pathname: '/verify-email' },
      { origin: 'https://example.test', pathname: '/reset-password' },
    );
    delivery = new VerificationDeliveryRepository(db);
    const module = await Test.createTestingModule({
      controllers: [NotificationInternalController],
      providers: [
        NotificationInternalService,
        { provide: NotificationServiceAuth, useValue: admission },
        { provide: VerificationNotificationRepository, useValue: repo },
        { provide: VerificationDeliveryRepository, useValue: delivery },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  beforeEach(async () => {
    await db.verificationNotification.deleteMany({
      where: { callerId: { in: [caller, foreign] } },
    });
  });
  afterAll(async () => {
    if (app) await app.close();
    if (db) {
      await db.verificationNotification.deleteMany({
        where: { callerId: { in: [caller, foreign] } },
      });
      await db.$disconnect();
    }
  });
  const post = (
    body: ReturnType<typeof input> | Record<string, unknown>,
    key: string,
  ) =>
    request(app.getHttpServer() as Server)
      .post(base + '/password-reset')
      .set('Authorization', 'Bearer fixture')
      .set('Idempotency-Key', key)
      .send(body);
  it('uses the same accepting composition for authorized verification submission and original scoped recovery', async () => {
    const body = input();
    const verification = {
      requestId: body.requestId,
      recipientEmail: body.recipientEmail,
      verificationUrl: 'https://example.test/verify-email#synthetic',
      expiresAt: body.expiresAt,
      templateId: 'email-verification-v1',
    };
    const accepted = await request(app.getHttpServer() as Server)
      .post(base + '/email-verification')
      .set('Authorization', 'Bearer fixture')
      .set('Idempotency-Key', body.requestId)
      .send(verification)
      .expect(202);
    const send = jest.fn().mockResolvedValue({
      outcome: 'ACCEPTED',
      providerReference: 'synthetic-sink',
    });
    expect(
      await new VerificationDeliveryWorker(delivery, crypto, {
        send,
      }).runOnce(),
    ).toBe('RECORDED');
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationUrl: verification.verificationUrl,
      }),
    );
    const result = await request(app.getHttpServer() as Server)
      .get(base + '/by-request/' + body.requestId)
      .set('Authorization', 'Bearer fixture')
      .expect(200);
    expect(metadata(result).status).toBe('SENT');
    expect(metadata(result).notificationId).toBe(
      metadata(accepted).notificationId,
    );
  });
  it('accepts once, encrypts reset payload and recovers safe caller-scoped metadata after lost response', async () => {
    const body = input();
    const first = await post(body, body.requestId)
      .expect(202)
      .expect('Cache-Control', 'no-store');
    const retry = await post(body, body.requestId).expect(200);
    expect(retry.body).toEqual(metadata(first));
    expect(Object.keys(metadata(first)).sort()).toEqual(
      [
        'notificationId',
        'requestId',
        'status',
        'deliveryOutcome',
        'expiresAt',
        'attempts',
        'cancellationRequested',
      ].sort(),
    );
    const stored = await db.verificationNotification.findUniqueOrThrow({
      where: { id: String(metadata(first).notificationId) },
      include: { payload: true },
    });
    expect(stored.templateId).toBe('password-reset-v1');
    expect(stored.payload).not.toBeNull();
    const plain = crypto.decrypt(stored.payload!, {
      notificationId: stored.id,
      callerId: caller,
    });
    expect(JSON.parse(plain)).toEqual({
      recipientEmail: body.recipientEmail,
      resetUrl: body.resetUrl,
    });
    expect(stored.payload!.ciphertext.toString()).not.toContain(body.resetUrl);
    await request(app.getHttpServer() as Server)
      .get(base + '/by-request/' + body.requestId)
      .set('Authorization', 'Bearer fixture')
      .expect(200)
      .expect(metadata(first));
    await request(app.getHttpServer() as Server)
      .get(base + '/' + stored.id)
      .set('Authorization', 'Bearer foreign')
      .expect(404);
    await request(app.getHttpServer() as Server)
      .get(base + '/' + randomUUID())
      .set('Authorization', 'Bearer foreign')
      .expect(404);
    await request(app.getHttpServer() as Server)
      .post(base + '/' + stored.id + '/cancel')
      .set('Authorization', 'Bearer foreign')
      .send({})
      .expect(404);
  });
  it('rejects unexpected fields, invalid bindings and insecure URLs without accepting jobs', async () => {
    const body = input();
    for (const patch of [
      { extra: true },
      { templateId: 'email-verification-v1' },
      { resetUrl: 'http://example.test/reset-password#secret' },
      { recipientEmail: 'a'.repeat(255) },
      { resetUrl: 'x'.repeat(2049) },
      { requestId: randomUUID() },
    ])
      await post({ ...body, ...patch }, body.requestId).expect(422);
    expect(
      await db.verificationNotification.count({ where: { callerId: caller } }),
    ).toBe(0);
    await request(app.getHttpServer() as Server)
      .post(base + '/password-reset')
      .set('Idempotency-Key', body.requestId)
      .send(body)
      .expect(401);
  });
  it('serializes identical concurrent submissions and conflicts on changed content or another template', async () => {
    const body = input();
    const replies = await Promise.all([
      post(body, body.requestId),
      post(body, body.requestId),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 202]);
    expect(
      await db.verificationNotification.count({ where: { callerId: caller } }),
    ).toBe(1);
    await post(
      { ...body, resetUrl: body.resetUrl + '-changed' },
      body.requestId,
    ).expect(409);
    await request(app.getHttpServer() as Server)
      .post(base + '/email-verification')
      .set('Authorization', 'Bearer fixture')
      .set('Idempotency-Key', body.requestId)
      .send({
        requestId: body.requestId,
        recipientEmail: body.recipientEmail,
        verificationUrl: 'https://example.test/verify-email#synthetic',
        expiresAt: body.expiresAt,
        templateId: 'email-verification-v1',
      })
      .expect(409);
  });
  it('cancels queued reset jobs idempotently without exposing payload and rejects supplied cancellation fields', async () => {
    const body = input();
    const first = await post(body, body.requestId).expect(202);
    const id = String(metadata(first).notificationId);
    await request(app.getHttpServer() as Server)
      .post(base + '/' + id + '/cancel')
      .set('Authorization', 'Bearer reader')
      .send({})
      .expect(403);
    await request(app.getHttpServer() as Server)
      .post(base + '/' + id + '/cancel')
      .set('Authorization', 'Bearer fixture')
      .send({ force: true })
      .expect(400);
    for (let i = 0; i < 2; i++) {
      const result = await request(app.getHttpServer() as Server)
        .post(base + '/' + id + '/cancel')
        .set('Authorization', 'Bearer fixture')
        .send({})
        .expect(200);
      expect(metadata(result).status).toBe('QUEUED');
      expect(metadata(result).cancellationRequested).toBe(true);
    }
    expect(
      await db.verificationPayload.count({ where: { notificationId: id } }),
    ).toBe(0);
  });
  it('persists uncertain SMTP outcome and cancellation intent without resending or issuing a replacement job', async () => {
    const body = input();
    const first = await post(body, body.requestId).expect(202),
      id = String(metadata(first).notificationId);
    const send = jest
      .fn()
      .mockRejectedValue(new Error('Synthetic transport uncertainty'));
    const worker = new VerificationDeliveryWorker(delivery, crypto, { send });
    expect(await worker.runOnce()).toBe('RECORDED');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        templateId: 'password-reset-v1',
        resetUrl: body.resetUrl,
      }),
    );
    const found = await request(app.getHttpServer() as Server)
      .get(base + '/by-request/' + body.requestId)
      .set('Authorization', 'Bearer fixture')
      .expect(200);
    expect(metadata(found).status).toBe('DELIVERY_UNKNOWN');
    const cancel = await request(app.getHttpServer() as Server)
      .post(base + '/' + id + '/cancel')
      .set('Authorization', 'Bearer fixture')
      .send({})
      .expect(200);
    expect(metadata(cancel).cancellationRequested).toBe(true);
    expect(metadata(cancel).deliveryOutcome).toBe('MAY_HAVE_BEEN_SENT');
    await post(body, body.requestId).expect(200);
    expect(await worker.runOnce()).toBe('IDLE');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
