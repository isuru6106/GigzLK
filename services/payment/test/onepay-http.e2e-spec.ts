import { beforeEach, afterEach, describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';
import { randomUUID } from 'node:crypto';

describe('OnePay HTTP transport gates', () => {
  let app: INestApplication<App>;
  beforeEach(async () => {
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({})
      .compile();
    app = fixture.createNestApplication({ rawBody: true });
    await app.init();
  });
  afterEach(() => app.close());
  it('mounts checkout, lookup and reconciliation without granting live funding authority', async () => {
    await request(app.getHttpServer())
      .post('/internal/v1/payments/onepay/checkouts')
      .send({ paymentId: randomUUID(), operationId: randomUUID() })
      .expect(503);
    await request(app.getHttpServer())
      .get('/internal/v1/payments/onepay/operations/' + randomUUID())
      .expect(503);
    await request(app.getHttpServer())
      .post(
        '/internal/v1/payments/onepay/operations/' +
          randomUUID() +
          '/reconcile',
      )
      .send({})
      .expect(503);
  });
  it('never accepts an unverified callback as payment evidence', async () => {
    const result = await request(app.getHttpServer())
      .post('/internal/v1/payments/onepay/callback')
      .send({ transaction_id: 'forged', status: true })
      .expect(503);
    expect(result.body).toEqual({ code: 'COLLECTION_UNAVAILABLE' });
    expect(result.headers['cache-control']).toBe('no-store');
  });
  it('rejects extra financial values and duplicate operation fields', async () => {
    await request(app.getHttpServer())
      .post('/internal/v1/payments/onepay/checkouts')
      .send({ paymentId: randomUUID(), operationId: randomUUID(), amount: 1 })
      .expect(409);
    await request(app.getHttpServer())
      .post('/internal/v1/payments/onepay/checkouts')
      .set('Content-Type', 'application/json')
      .send(
        '{"paymentId":"' +
          randomUUID() +
          '","operationId":"' +
          randomUUID() +
          '","operationId":"' +
          randomUUID() +
          '"}',
      )
      .expect(409);
  });
});
