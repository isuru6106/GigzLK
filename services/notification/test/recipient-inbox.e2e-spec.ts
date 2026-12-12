import { beforeEach, afterEach, describe, it, expect } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import request from 'supertest';
import {
  RecipientInboxModule,
  RecipientInboxAuthority,
  type InboxAdmission,
} from '../src/recipient-inbox';
import { DatabaseService } from '../src/database.service';
import { randomUUID } from 'node:crypto';

describe('recipient inbox HTTP default-deny and strict input', () => {
  let app: INestApplication<App>;
  beforeEach(async () => {
    const fixture = await Test.createTestingModule({
      imports: [RecipientInboxModule],
    })
      .overrideProvider(DatabaseService)
      .useValue({})
      .compile();
    app = fixture.createNestApplication({ rawBody: true });
    await app.init();
  });
  afterEach(() => app.close());
  it('mounts read, mark and event intake without accepting client identity', async () => {
    await request(app.getHttpServer())
      .get('/internal/v1/notifications/recipient-inbox')
      .expect(503);
    await request(app.getHttpServer())
      .post(
        '/internal/v1/notifications/recipient-inbox/' + randomUUID() + '/read',
      )
      .send({ operationId: randomUUID() })
      .expect(503);
    await request(app.getHttpServer())
      .post('/internal/v1/notifications/recipient-inbox/events')
      .send({})
      .expect(503);
  });
  it('rejects duplicate keys before persistence when supplied a synthetic admission', async () => {
    const identity = {
      accountId: randomUUID(),
      serviceId: 'synthetic-fixture',
    };
    const admission: InboxAdmission = {
      verify: () => Promise.resolve(identity),
      require: () => Promise.resolve(),
    };
    app.get(RecipientInboxAuthority).admit = () => Promise.resolve(admission);
    const response = await request(app.getHttpServer())
      .post(
        '/internal/v1/notifications/recipient-inbox/' + randomUUID() + '/read',
      )
      .set('Content-Type', 'application/json')
      .send(
        '{"operationId":"' +
          randomUUID() +
          '","operationId":"' +
          randomUUID() +
          '"}',
      )
      .expect(400);
    expect(response.body).toEqual({ code: 'INVALID_REQUEST' });
  });
});
