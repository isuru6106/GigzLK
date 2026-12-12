import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';
import {
  MoneyMovementAuthority,
  MoneyMovementRecovery,
} from '../src/payments/money-movements';

describe('Default-denying money movement HTTP transports', () => {
  let app: INestApplication<App>;
  const transaction = jest.fn();
  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ $transaction: transaction })
      .compile();
    app = m.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  const op = '00000000-0000-4000-8000-000000000001';
  it.each([
    ['/refunds', { operationId: op, paymentId: op, amountMinor: '100' }],
    ['/withdrawals', { operationId: op, amountMinor: '100' }],
    [`/movements/${op}/reconcile`, {}],
  ])(
    'keeps %s denied without admitting a principal or writing funds',
    async (path, body) => {
      await request(app.getHttpServer())
        .post('/internal/v1/payments' + String(path))
        .set('Authorization', 'Bearer untrusted-proof')
        .send(body)
        .expect(503)
        .expect('Cache-Control', 'no-store');
      expect(transaction).not.toHaveBeenCalled();
    },
  );
  it.each(['/withdrawals', `/movements/${op}`])(
    'denies history/lookup %s without state disclosure',
    async (path) => {
      await request(app.getHttpServer())
        .get('/internal/v1/payments' + path)
        .set('Authorization', 'Bearer untrusted-proof')
        .expect(503)
        .expect('Cache-Control', 'no-store');
      expect(transaction).not.toHaveBeenCalled();
    },
  );
  it('distinguishes invalid inbound service proof from an invalid user session', async () => {
    const r = await request(app.getHttpServer())
      .post('/internal/v1/payments/withdrawals')
      .send({ operationId: op, amountMinor: '100' })
      .expect(401);
    expect((r.body as { code: string }).code).toBe('SERVICE_AUTH_INVALID');
  });
  it.each([
    { operationId: op, amountMinor: '100', workerAccountId: op },
    { operationId: op, amountMinor: 100 },
    { operationId: op, amountMinor: '100', state: 'PAID' },
  ])('strictly rejects extra or mistyped fields %j', async (body) => {
    await request(app.getHttpServer())
      .post('/internal/v1/payments/withdrawals')
      .set('Authorization', 'Bearer test')
      .send(body)
      .expect(400);
  });
  it('registers only default-denying runtime authority and recovery adapters', () => {
    expect(app.get(MoneyMovementAuthority).constructor).toBe(
      MoneyMovementAuthority,
    );
    expect(app.get(MoneyMovementRecovery).constructor).toBe(
      MoneyMovementRecovery,
    );
  });
});
