import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';
import { configureHttp } from '../src/configure-http';
import { RECOVERY_CANCEL_PATH } from '../src/recovery-runtime/recovery-wire';
describe('default-disabled recovery runtime HTTP', () => {
  let app: INestApplication<App>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ checkReadiness: () => Promise.resolve() })
      .compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  });
  afterAll(async () => app.close());
  it('exposes unavailable integration readiness without affecting liveness', async () => {
    await request(app.getHttpServer())
      .get('/health/recovery')
      .expect(503)
      .expect('Cache-Control', 'no-store');
    await request(app.getHttpServer()).get('/health/live').expect(200);
  });
  it('cannot be enabled by caller input or a service assertion alone', async () => {
    const result = await request(app.getHttpServer())
      .post(RECOVERY_CANCEL_PATH)
      .set('Authorization', 'Bearer arbitrary')
      .send({ enabled: true })
      .expect(503);
    expect(result.body).toEqual({
      code: 'AUTH_UNAVAILABLE',
      outcome: 'UNCONFIRMED',
    });
  });
  it('bounds raw payloads and never echoes malformed/credential input', async () => {
    for (const body of ['{"password":"private-marker",', 'x'.repeat(4097)]) {
      const result = await request(app.getHttpServer())
        .post(RECOVERY_CANCEL_PATH)
        .set('Content-Type', 'application/json')
        .send(body)
        .expect(400);
      expect(result.body).toEqual({
        code: 'INVALID_RECOVERY_REQUEST',
        outcome: 'UNCONFIRMED',
      });
    }
  });
  it('does not accept query/operation aliases', async () => {
    await request(app.getHttpServer())
      .post(RECOVERY_CANCEL_PATH + '?grantId=not-proof')
      .send({})
      .expect(404);
    await request(app.getHttpServer()).get(RECOVERY_CANCEL_PATH).expect(404);
  });
});
