import { afterEach, describe, it, expect, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';
import {
  PayHereCollectionController,
  PayHereHttpFactory,
} from '../src/payhere/collection-http';
import { PayHereCheckout } from '../src/payhere/payhere.provider';
import { environment, notification } from './payhere.fixture';
import { randomUUID } from 'node:crypto';

describe('PayHere HTTP verified callback boundary and runtime denial', () => {
  let app: INestApplication<App> | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  async function runtime() {
    const m = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ $transaction: jest.fn() })
      .compile();
    app = m.createNestApplication({ rawBody: true });
    await app.init();
    return app.getHttpServer();
  }
  for (const path of [
    'checkouts',
    'operations/' + randomUUID() + '/reconcile',
    'notify',
  ])
    it(
      'default mode denies ' + path + ' without browser or financial effects',
      async () => {
        const server = await runtime();
        await request(server)
          .post('/internal/v1/payments/payhere/' + path)
          .send({ paymentId: randomUUID(), operationId: randomUUID() })
          .expect(503)
          .expect('Cache-Control', 'no-store');
      },
    );
  it('retired provider paths and browser return/cancel routes are not executable', async () => {
    const server = await runtime();
    for (const path of [
      '/internal/v1/payments/onepay/checkouts',
      '/internal/v1/payments/onepay/callback',
      '/internal/v1/payments/payhere/return',
      '/internal/v1/payments/payhere/cancel',
    ])
      await request(server).post(path).send({ status_code: 2 }).expect(404);
  });
  it('parses form callbacks with the real verifier; a valid duplicate returns the same acknowledgement', async () => {
    const provider = new PayHereCheckout(environment()),
      order = 'PH0123456789ABCDEF01234567',
      seen = new Set<string>();
    const notify = jest.fn((raw: Buffer, type: string) => {
      const proof = provider.verify(raw, type);
      seen.add(proof.fingerprint);
      return Promise.resolve('OK');
    });
    const m = await Test.createTestingModule({
      controllers: [PayHereCollectionController],
      providers: [
        {
          provide: PayHereHttpFactory,
          useValue: {
            forRequest() {
              return { notify };
            },
          },
        },
      ],
    }).compile();
    app = m.createNestApplication({ rawBody: true });
    await app.init();
    const server = app.getHttpServer();
    const raw = notification(order).toString();
    for (let i = 0; i < 2; i++)
      await request(server)
        .post('/internal/v1/payments/payhere/notify')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send(raw)
        .expect(200)
        .expect('OK');
    expect(seen.size).toBe(1);
    await request(server)
      .post('/internal/v1/payments/payhere/notify')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(raw + '&status_code=2')
      .expect(409);
    await request(server)
      .post('/internal/v1/payments/payhere/notify')
      .set('Content-Type', 'application/json')
      .send({ status_code: 2 })
      .expect(409);
  });
});
