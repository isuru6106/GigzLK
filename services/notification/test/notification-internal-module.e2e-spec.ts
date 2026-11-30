import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import { DatabaseService } from '../src/database.service';
import { NotificationInternalModule } from '../src/email-verification/notification-internal.module';

describe('Notification internal module default denial', () => {
  let app: INestApplication;

  const notificationId = 'abcdef00-0000-4000-8000-000000000001';
  const requestId = 'abcdef00-0000-4000-8000-000000000002';
  const base = '/internal/v1/notifications';

  const storageAccess = jest.fn(() => {
    throw new Error('Storage must not be accessed before authorization');
  });

  const database = {
    $transaction: storageAccess,
    $queryRaw: storageAccess,
    $executeRaw: storageAccess,
    verificationNotification: {
      findFirst: storageAccess,
      findUnique: storageAccess,
      create: storageAccess,
      updateMany: storageAccess,
    },
    verificationPayload: {
      create: storageAccess,
      deleteMany: storageAccess,
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        NotificationInternalModule.register({
          NOTIFICATION_INTERNAL_API_ENABLED: 'true',
          NOTIFICATION_VERIFICATION_ORIGIN: 'https://marketplace.example.test',
          NOTIFICATION_VERIFICATION_PATH: '/verify-email',
          NOTIFICATION_ENCRYPTION_KEY_ID: 'synthetic-encryption',
          NOTIFICATION_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 1).toString(
            'base64',
          ),
          NOTIFICATION_FINGERPRINT_KEY_ID: 'synthetic-fingerprint',
          NOTIFICATION_FINGERPRINT_KEY_BASE64: Buffer.alloc(32, 2).toString(
            'base64',
          ),
        }),
      ],
    })
      .overrideProvider(DatabaseService)
      .useValue(database)
      .compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it.each([
    ['POST', '/email-verification'],
    ['GET', `/by-request/${requestId}`],
    ['GET', `/${notificationId}`],
    ['POST', `/${notificationId}/cancel`],
  ])(
    'denies %s %s while service authentication is unavailable',
    async (method, path) => {
      const client = request(app.getHttpServer() as Server);
      const pending =
        method === 'POST'
          ? client.post(`${base}${path}`)
          : client.get(`${base}${path}`);

      pending.set('Authorization', 'Bearer synthetic-untrusted-credential');

      if (path === '/email-verification') {
        pending.set('Idempotency-Key', requestId).send({
          requestId,
          recipientEmail: 'synthetic@example.test',
          verificationUrl:
            'https://marketplace.example.test/verify-email#synthetic-token',
          expiresAt: '2030-01-01T12:30:00.000Z',
          templateId: 'email-verification-v1',
        });
      } else if (method === 'POST') {
        pending.send({});
      }

      const response = await pending
        .expect('Cache-Control', 'no-store')
        .expect(503);

      expect(response.body).toEqual({
        code: 'SERVICE_AUTH_UNAVAILABLE',
        message: 'Service authentication is unavailable',
        requestId: expect.any(String),
      });

      expect(storageAccess).not.toHaveBeenCalled();
    },
  );
});

describe('Notification internal module enablement', () => {
  it.each([undefined, 'false'])(
    'does not register internal routes when enablement is %s',
    async (enabled) => {
      const module = await Test.createTestingModule({
        imports: [
          NotificationInternalModule.register({
            NOTIFICATION_INTERNAL_API_ENABLED: enabled,
          }),
        ],
      }).compile();

      const app = module.createNestApplication();

      try {
        await app.init();

        await request(app.getHttpServer() as Server)
          .get(
            '/internal/v1/notifications/abcdef00-0000-4000-8000-000000000001',
          )
          .expect(404);
      } finally {
        await app.close();
      }
    },
  );

  it('rejects invalid enablement', () => {
    expect(() =>
      NotificationInternalModule.register({
        NOTIFICATION_INTERNAL_API_ENABLED: 'yes',
      }),
    ).toThrow('Invalid notification internal API enablement');
  });

  it('requires explicit configuration when enabled', () => {
    expect(() =>
      NotificationInternalModule.register({
        NOTIFICATION_INTERNAL_API_ENABLED: 'true',
      }),
    ).toThrow();
  });
});
