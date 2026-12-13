import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';

describe('Actual Payment runtime profile composition remains denied', () => {
  const originalProfile = process.env.PAYMENT_RUNTIME_PROFILE,
    originalMode = process.env.NODE_ENV;
  let app: INestApplication<App> | undefined;
  const transaction = jest.fn();
  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (originalProfile === undefined)
      delete process.env.PAYMENT_RUNTIME_PROFILE;
    else process.env.PAYMENT_RUNTIME_PROFILE = originalProfile;
    if (originalMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalMode;
  });
  async function module() {
    return Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ $transaction: transaction })
      .compile();
  }
  it('reviewed profile alone supplies no refund, withdrawal or collection permission', async () => {
    process.env.NODE_ENV = 'test';
    process.env.PAYMENT_RUNTIME_PROFILE = 'REVIEWED_NON_PRODUCTION';
    app = (await module()).createNestApplication();
    await app.init();
    for (const path of ['/withdrawals', '/refunds']) {
      const body =
        path === '/refunds'
          ? {
              operationId: '00000000-0000-4000-8000-000000000001',
              paymentId: '00000000-0000-4000-8000-000000000002',
              amountMinor: '100',
            }
          : {
              operationId: '00000000-0000-4000-8000-000000000001',
              amountMinor: '100',
            };
      await request(app.getHttpServer())
        .post('/internal/v1/payments' + path)
        .set('Authorization', 'Bearer untrusted')
        .send(body)
        .expect(503);
    }
    expect(transaction).not.toHaveBeenCalled();
  });
  it('production cannot initialize the reviewed-only runtime profile', async () => {
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_RUNTIME_PROFILE = 'REVIEWED_NON_PRODUCTION';
    app = (await module()).createNestApplication();
    await expect(app.init()).rejects.toThrow();
  });
});
