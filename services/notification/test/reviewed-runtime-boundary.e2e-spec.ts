import { afterEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database.service';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';

describe('Actual Notification runtime profile composition remains denied', () => {
  const originalProfile = process.env.NOTIFICATION_RUNTIME_PROFILE,
    originalMode = process.env.NODE_ENV;
  let app: INestApplication<App> | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
    if (originalProfile === undefined)
      delete process.env.NOTIFICATION_RUNTIME_PROFILE;
    else process.env.NOTIFICATION_RUNTIME_PROFILE = originalProfile;
    if (originalMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalMode;
  });
  async function module() {
    return Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({})
      .compile();
  }
  it('reviewed profile alone supplies no recipient or producer authority', async () => {
    process.env.NODE_ENV = 'test';
    process.env.NOTIFICATION_RUNTIME_PROFILE = 'REVIEWED_NON_PRODUCTION';
    app = (await module()).createNestApplication();
    await app.init();
    await request(app.getHttpServer())
      .get('/internal/v1/notifications/recipient-inbox')
      .set('Authorization', 'Bearer untrusted')
      .expect(503);
  });
  it('production cannot initialize the reviewed-only runtime profile', async () => {
    process.env.NODE_ENV = 'production';
    process.env.NOTIFICATION_RUNTIME_PROFILE = 'REVIEWED_NON_PRODUCTION';
    app = (await module()).createNestApplication();
    await expect(app.init()).rejects.toThrow();
  });
});
