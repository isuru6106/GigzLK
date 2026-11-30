import type { Server } from 'node:http';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import request from 'supertest';
import { NotificationInternalController } from '../src/email-verification/notification-internal.controller';
import { NotificationInternalService } from '../src/email-verification/notification-internal.service';
import { NotificationServiceAuth } from '../src/email-verification/notification-service-auth';
import type { NotificationOperation } from '../src/email-verification/notification-service-auth';
import { VerificationDeliveryRepository } from '../src/email-verification/verification-delivery.repository';
import {
  VerificationNotificationRepository,
  VerificationRequestConflictError,
} from '../src/email-verification/verification-notification.repository';

class TestServiceAuth extends NotificationServiceAuth {
  override execute<T>(
    authorization: string | undefined,
    operation: NotificationOperation,
    action: (callerId: string) => T | Promise<T>,
  ): Promise<T> {
    if (authorization === 'Bearer synthetic-reader') {
      if (operation !== 'READ_VERIFICATION') {
        return Promise.reject(new ForbiddenException());
      }

      return Promise.resolve().then(() => action('synthetic-reader'));
    }

    if (authorization !== 'Bearer synthetic-auth') {
      return Promise.reject(new UnauthorizedException());
    }

    return Promise.resolve().then(() => action('synthetic-auth'));
  }
}

describe('Internal Notification API', () => {
  let app: INestApplication;

  const notificationId = 'abcdef00-0000-4000-8000-000000000001';
  const requestId = 'abcdef00-0000-4000-8000-000000000002';
  const base = '/internal/v1/notifications';

  const metadata = {
    notificationId,
    requestId,
    status: 'QUEUED',
    deliveryOutcome: 'NOT_SENT',
    expiresAt: '2030-01-01T12:30:00.000Z',
    attempts: 0,
    cancellationRequested: false,
  };

  const input = {
    requestId,
    recipientEmail: 'synthetic@example.test',
    verificationUrl:
      'https://marketplace.example.test/verify-email#synthetic-token',
    expiresAt: metadata.expiresAt,
    templateId: 'email-verification-v1',
  };

  const notifications = {
    accept: jest.fn<VerificationNotificationRepository['accept']>(),
    findById: jest.fn<VerificationNotificationRepository['findById']>(),
    findByRequestId:
      jest.fn<VerificationNotificationRepository['findByRequestId']>(),
  };

  const delivery = {
    cancel: jest.fn<VerificationDeliveryRepository['cancel']>(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [NotificationInternalController],
      providers: [
        NotificationInternalService,
        {
          provide: NotificationServiceAuth,
          useClass: TestServiceAuth,
        },
        {
          provide: VerificationNotificationRepository,
          useValue: notifications,
        },
        {
          provide: VerificationDeliveryRepository,
          useValue: delivery,
        },
      ],
    }).compile();

    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    jest.resetAllMocks();

    notifications.accept.mockResolvedValue({
      created: true,
      notification: metadata,
    });
    notifications.findById.mockResolvedValue(metadata);
    notifications.findByRequestId.mockResolvedValue(metadata);
    delivery.cancel.mockResolvedValue(true);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('returns 202 and safe metadata for a new submission', async () => {
    const response = await request(app.getHttpServer() as Server)
      .post(`${base}/email-verification`)
      .set('Authorization', 'Bearer synthetic-auth')
      .set('Idempotency-Key', requestId)
      .send(input)
      .expect('Cache-Control', 'no-store')
      .expect(202);

    expect(response.body).toEqual(metadata);
    expect(notifications.accept).toHaveBeenCalledWith(
      'synthetic-auth',
      input,
      requestId,
    );
  });

  it('returns 200 for an existing identical submission', async () => {
    notifications.accept.mockResolvedValue({
      created: false,
      notification: metadata,
    });

    await request(app.getHttpServer() as Server)
      .post(`${base}/email-verification`)
      .set('Authorization', 'Bearer synthetic-auth')
      .set('Idempotency-Key', requestId)
      .send(input)
      .expect('Cache-Control', 'no-store')
      .expect(200);
  });

  it('rejects missing credentials without accessing storage', async () => {
    await request(app.getHttpServer() as Server)
      .get(`${base}/${notificationId}`)
      .expect('Cache-Control', 'no-store')
      .expect(401);

    expect(notifications.findById).not.toHaveBeenCalled();
  });

  it('rejects invalid credentials without accessing storage', async () => {
    await request(app.getHttpServer() as Server)
      .get(`${base}/${notificationId}`)
      .set('Authorization', 'Bearer invalid')
      .expect(401);

    expect(notifications.findById).not.toHaveBeenCalled();
  });

  it('denies cancellation to a read-only service', async () => {
    await request(app.getHttpServer() as Server)
      .post(`${base}/${notificationId}/cancel`)
      .set('Authorization', 'Bearer synthetic-reader')
      .send({})
      .expect('Cache-Control', 'no-store')
      .expect(403);

    expect(delivery.cancel).not.toHaveBeenCalled();
  });

  it('passes only the authenticated identity to status lookup', async () => {
    await request(app.getHttpServer() as Server)
      .get(`${base}/${notificationId}`)
      .set('Authorization', 'Bearer synthetic-reader')
      .set('X-Caller-Id', 'spoofed-service')
      .expect(200);

    expect(notifications.findById).toHaveBeenCalledWith(
      'synthetic-reader',
      notificationId,
    );
  });

  it('looks up a request within the authenticated caller scope', async () => {
    await request(app.getHttpServer() as Server)
      .get(`${base}/by-request/${requestId}`)
      .set('Authorization', 'Bearer synthetic-auth')
      .expect('Cache-Control', 'no-store')
      .expect(200);

    expect(notifications.findByRequestId).toHaveBeenCalledWith(
      'synthetic-auth',
      requestId,
    );
  });

  it('returns a safe 404 for an undisclosable record', async () => {
    notifications.findById.mockResolvedValue(null);

    const response = await request(app.getHttpServer() as Server)
      .get(`${base}/${notificationId}`)
      .set('Authorization', 'Bearer synthetic-auth')
      .expect('Cache-Control', 'no-store')
      .expect(404);

    expect(response.body).toEqual({
      code: 'NOTIFICATION_NOT_FOUND',
      message: 'Notification not found',
      requestId: expect.any(String),
    });
  });

  it('rejects an invalid notification UUID', async () => {
    await request(app.getHttpServer() as Server)
      .get(`${base}/invalid-id`)
      .set('Authorization', 'Bearer synthetic-auth')
      .expect(400);

    expect(notifications.findById).not.toHaveBeenCalled();
  });

  it('rejects a missing idempotency key', async () => {
    await request(app.getHttpServer() as Server)
      .post(`${base}/email-verification`)
      .set('Authorization', 'Bearer synthetic-auth')
      .send(input)
      .expect(400);

    expect(notifications.accept).not.toHaveBeenCalled();
  });

  it('returns 409 for a request binding conflict', async () => {
    notifications.accept.mockRejectedValue(
      new VerificationRequestConflictError(),
    );

    await request(app.getHttpServer() as Server)
      .post(`${base}/email-verification`)
      .set('Authorization', 'Bearer synthetic-auth')
      .set('Idempotency-Key', requestId)
      .send(input)
      .expect('Cache-Control', 'no-store')
      .expect(409);
  });

  it('cancels using the authenticated caller identity', async () => {
    await request(app.getHttpServer() as Server)
      .post(`${base}/${notificationId}/cancel`)
      .set('Authorization', 'Bearer synthetic-auth')
      .send({})
      .expect('Cache-Control', 'no-store')
      .expect(200);

    expect(delivery.cancel).toHaveBeenCalledWith(
      'synthetic-auth',
      notificationId,
    );
  });

  it('rejects unexpected cancellation fields', async () => {
    await request(app.getHttpServer() as Server)
      .post(`${base}/${notificationId}/cancel`)
      .set('Authorization', 'Bearer synthetic-auth')
      .send({ callerId: 'spoofed-service' })
      .expect(400);

    expect(delivery.cancel).not.toHaveBeenCalled();
  });

  it('hides raw storage errors', async () => {
    notifications.findById.mockRejectedValue(
      new Error('synthetic-sensitive-database-detail'),
    );

    const response = await request(app.getHttpServer() as Server)
      .get(`${base}/${notificationId}`)
      .set('Authorization', 'Bearer synthetic-auth')
      .expect('Cache-Control', 'no-store')
      .expect(503);

    expect(response.body).toEqual({
      code: 'NOTIFICATION_UNAVAILABLE',
      message: 'Notification service is unavailable',
      requestId: expect.any(String),
    });
  });
});
