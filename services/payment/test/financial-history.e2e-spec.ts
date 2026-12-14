import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';

describe('Financial history transport defaults', () => {
  let app: INestApplication<App>;
  const transaction = jest.fn();
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ $transaction: transaction })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());
  const payment = '00000000-0000-4000-8000-000000000001';
  it.each(['financial-history', 'release-statement'])(
    'denies %s with no private read or financial write',
    async (path) => {
      const result = await request(app.getHttpServer())
        .get(`/internal/v1/payments/${payment}/${path}`)
        .set('Authorization', 'Bearer untrusted-service-proof')
        .expect(503)
        .expect('Cache-Control', 'no-store');
      expect((result.body as { code: string }).code).toBe('AUTH_UNAVAILABLE');
      expect(transaction).not.toHaveBeenCalled();
    },
  );
  it('distinguishes invalid service admission from user-session denial', async () => {
    const result = await request(app.getHttpServer())
      .get(`/internal/v1/payments/${payment}/release-statement`)
      .expect(401)
      .expect('Cache-Control', 'no-store');
    expect((result.body as { code: string }).code).toBe('SERVICE_AUTH_INVALID');
  });
});
