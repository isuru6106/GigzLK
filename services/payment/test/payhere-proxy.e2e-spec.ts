import { jest } from '@jest/globals';
import { PayHereHttpFactory } from '../src/payhere/collection-http';
import { PayHereCollectionAuthority } from '../src/payhere/collection.ports';
import type { DatabaseService } from '../src/database.service';
import type { Request } from 'express';
import { environment } from './payhere.fixture';
import { afterEach, describe, it, expect } from '@jest/globals';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { createSandboxNotifyProxy } from '../src/payhere/sandbox-notify-proxy';
const env = () => ({
  NODE_ENV: 'test',
  PAYHERE_SANDBOX: 'true',
  PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED: 'true',
  PAYMENT_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
});
let upstream: Server | undefined;
afterEach(async () => {
  if (upstream)
    await new Promise<void>((resolve) => upstream!.close(() => resolve()));
  upstream = undefined;
});
describe('notify-only loopback proxy (disposable fixture upstream)', () => {
  it('denies startup without explicit sandbox profile', () => {
    for (const changed of [
      {},
      { PAYHERE_SANDBOX: 'false' },
      { PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED: undefined },
      { NODE_ENV: 'production' },
      { PAYMENT_RUNTIME_PROFILE: 'DISABLED' },
    ]) {
      const config = Object.keys(changed).length
        ? { ...env(), ...changed }
        : {};
      expect(() => createSandboxNotifyProxy(config)).toThrow();
    }
  });
  it('forwards exact POST bytes only to the fixed loopback target; strips caller headers', async () => {
    let calls = 0,
      bytes = '',
      headers: import('node:http').IncomingHttpHeaders = {};
    upstream = createServer((req, res) => {
      calls++;
      headers = req.headers;
      req.on('data', (c) => {
        bytes += String(c);
      });
      req.on('end', () => {
        res.end('OK');
      });
    });
    await new Promise<void>((resolve) =>
      upstream!.listen(0, '127.0.0.1', resolve),
    );
    const port = (upstream.address() as AddressInfo).port;
    // Fixture redirects only the network destination; assert production options first.
    const forward = ((
      options: import('node:http').RequestOptions,
      callback: (r: import('node:http').IncomingMessage) => void,
    ) => {
      expect(options.hostname).toBe('127.0.0.1');
      expect(options.port).toBe(3010);
      return httpRequest({ ...options, port }, callback);
    }) as typeof httpRequest;
    const proxy = createSandboxNotifyProxy(env(), forward);
    const body = 'merchant_id=1234567&md5sig=fixture';
    await request(proxy)
      .post('/internal/v1/payments/payhere/notify')
      .type('form')
      .set('Authorization', 'Bearer fixture')
      .set('Cookie', 'fixture=private')
      .set('X-Forwarded-For', 'untrusted')
      .send(body)
      .expect(200, 'OK');
    expect(calls).toBe(1);
    expect(bytes).toBe(body);
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
    expect(headers['x-forwarded-for']).toBeUndefined();
  });
  it('blocks every alternate route/method, query and encoded variant before upstream', async () => {
    let calls = 0;
    const forward = (() => {
      calls++;
      throw Error('Must never forward');
    }) as unknown as typeof httpRequest;
    const proxy = createSandboxNotifyProxy(env(), forward),
      path = '/internal/v1/payments/payhere/notify';
    for (const route of [
      path + '?x=1',
      path + '/',
      path.replace('notify', '%6eotify'),
      path.replace('/notify', '//notify'),
      '/internal/v1/payments/payhere/checkouts',
      '/internal/v1/payments/payhere/operations/fixture',
      '/internal/v1/payments/payhere/operations/fixture/reconcile',
      '/reconcile',
      '/health/live',
      '/',
    ])
      await request(proxy).post(route).type('form').send('x=1').expect(404);
    for (const method of [
      'get',
      'head',
      'put',
      'patch',
      'delete',
      'options',
    ] as const)
      await request(proxy)[method](path).expect(404);
    await request(proxy).post(path).send({ x: 1 }).expect(415);
    expect(calls).toBe(0);
  });
  it('preserves unavailable/conflict outcomes without exposing upstream details or following redirects', async () => {
    let status = 503;
    upstream = createServer((_req, res) => {
      res.writeHead(status, { Location: 'https://fixture.invalid/private' });
      res.end('private upstream body');
    });
    await new Promise<void>((resolve) =>
      upstream!.listen(0, '127.0.0.1', resolve),
    );
    const port = (upstream.address() as AddressInfo).port;
    const forward = ((
      options: import('node:http').RequestOptions,
      callback: (r: import('node:http').IncomingMessage) => void,
    ) => httpRequest({ ...options, port }, callback)) as typeof httpRequest;
    const proxy = createSandboxNotifyProxy(env(), forward);
    for (const code of [503, 409, 302, 200]) {
      status = code;
      const response = await request(proxy)
        .post('/internal/v1/payments/payhere/notify')
        .type('form')
        .send('fixture=1')
        .expect(code === 409 ? 409 : 503);
      expect(response.text).toBe('');
      expect(response.headers.location).toBeUndefined();
    }
  });
});

it('raw request targets retain empty-query and encoded-path denial without URL normalization', async () => {
  let calls = 0;
  const forward = (() => {
    calls++;
    throw Error('fixture must not forward');
  }) as unknown as typeof httpRequest;
  const proxy = createSandboxNotifyProxy(env(), forward);
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const port = (proxy.address() as AddressInfo).port;
    for (const path of [
      '/internal/v1/payments/payhere/notify?',
      '/internal/v1/payments/payhere/%6eotify',
      '/internal/v1/payments/payhere/../payhere/notify',
    ]) {
      const status = await new Promise<number | undefined>(
        (resolve, reject) => {
          const outgoing = httpRequest(
            {
              hostname: '127.0.0.1',
              port,
              method: 'POST',
              path,
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            },
            (result) => {
              result.resume();
              result.on('end', () => resolve(result.statusCode));
            },
          );
          outgoing.on('error', reject);
          outgoing.end('fixture=1');
        },
      );
      expect(status).toBe(404);
    }
    expect(calls).toBe(0);
  } finally {
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});

it('real HTTP factory requires both opt-in and independently installed host bindings', async () => {
  const before = { ...process.env };
  const authority = new PayHereCollectionAuthority();
  const admit = jest
    .spyOn(authority, 'admit')
    .mockRejectedValue(new Error('fixture admission rejected'));
  const host = { forRequest: () => authority };
  const paymentId = '11111111-1111-4111-8111-111111111111',
    operationId = '22222222-2222-4222-8222-222222222222';
  try {
    Object.assign(process.env, environment(), {
      PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED: 'true',
    });
    const db = {} as DatabaseService;
    expect(() =>
      new PayHereHttpFactory(db).forRequest({} as Request),
    ).toThrow();
    process.env.PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED = 'false';
    await expect(
      new PayHereHttpFactory(db, host)
        .forRequest({} as Request)
        .checkout(paymentId, operationId),
    ).rejects.toThrow();
    expect(admit).not.toHaveBeenCalled();
    process.env.PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED = 'true';
    await expect(
      new PayHereHttpFactory(db, host)
        .forRequest({} as Request)
        .checkout(paymentId, operationId),
    ).rejects.toThrow('fixture admission rejected');
    expect(admit).toHaveBeenCalledWith('checkout', paymentId);
  } finally {
    for (const key of Object.keys(process.env))
      if (!(key in before)) delete process.env[key];
    Object.assign(process.env, before);
  }
});

it('disabling sandbox while upstream response is withheld denies acknowledgement', async () => {
  const config = env();
  let entered!: () => void, release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  upstream = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      entered();
      void held.then(() => {
        res.end('OK');
      });
    });
  });
  await new Promise<void>((resolve) =>
    upstream!.listen(0, '127.0.0.1', resolve),
  );
  const port = (upstream.address() as AddressInfo).port;
  const forward = ((
    options: import('node:http').RequestOptions,
    callback: (r: import('node:http').IncomingMessage) => void,
  ) => httpRequest({ ...options, port }, callback)) as typeof httpRequest;
  const proxy = createSandboxNotifyProxy(config, forward);
  const pending = request(proxy)
    .post('/internal/v1/payments/payhere/notify')
    .type('form')
    .send('fixture=1')
    .expect(503)
    .then((result) => result);
  await waiting;
  config.PAYHERE_SANDBOX = 'false';
  release();
  const result = await pending;
  expect(result.text).toBe('');
});
