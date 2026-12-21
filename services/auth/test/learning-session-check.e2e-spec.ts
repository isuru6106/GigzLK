import {
  INestApplication,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AccessSigningKeyService } from '../src/access-tokens/access-signing-key.service';
import { verifyMarketplaceAccessToken } from '../src/access-tokens/verify-marketplace-access-token';
import { configureHttp } from '../src/configure-http';
import { DatabaseService } from '../src/database.service';
import { AssertionKeysService } from '../src/service-auth/assertion-keys.service';
import { AssertionReplayService } from '../src/service-auth/assertion-replay.service';
import { validateServiceAssertion } from '../src/service-auth/assertion-validator';
import { MarketplaceSessionStateService } from '../src/sessions/marketplace-session-state.service';

describe('Learning private session check', () => {
  const path = '/internal/v1/auth/session/check';
  const learning = 'urn:gigzlk:local:service:learning';
  const auth = 'urn:gigzlk:local:auth';
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signingKey = {
    kid: 'user-access',
    ...generateKeyPairSync('rsa', { modulusLength: 2048 }),
  };
  const account = '11111111-1111-4111-8111-111111111111';
  const session = '22222222-2222-4222-8222-222222222222';
  const state = jest.fn();
  const consume = jest.fn();
  const used = new Set<string>();
  let app: INestApplication<App>;

  function signed(header: object, payload: object, key = keys.privateKey) {
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const input = encode(header) + '.' + encode(payload);
    return (
      input +
      '.' +
      sign('sha256', Buffer.from(input), key).toString('base64url')
    );
  }

  function assertion(overrides = {}) {
    const now = Math.floor(Date.now() / 1000);
    return signed(
      { alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'learning' },
      {
        iss: learning,
        sub: learning,
        aud: auth,
        iat: now,
        exp: now + 30,
        jti: randomBytes(16).toString('hex'),
        ...overrides,
      },
    );
  }

  function userToken(overrides = {}) {
    const now = Math.floor(Date.now() / 1000);
    return signed(
      { alg: 'RS256', typ: 'at+jwt', kid: signingKey.kid },
      {
        iss: auth,
        sub: account,
        sid: session,
        aud: 'marketplace',
        jti: randomBytes(16).toString('hex'),
        iat: now,
        exp: now + 120,
        auth_time: now - 5,
        amr: ['pwd'],
        ...overrides,
      },
      signingKey.privateKey,
    );
  }

  beforeAll(async () => {
    const names = [
      'AUTH_LEARNING_SERVICE_ISSUER',
      'AUTH_OPERATIONS_SERVICE_ISSUER',
      'AUTH_MARKETPLACE_SERVICE_ISSUER',
      'AUTH_MARKETPLACE_BFF_ISSUER',
      'AUTH_ADMIN_BFF_ISSUER',
    ];
    const previous = names.map((name) => process.env[name]);
    process.env.AUTH_LEARNING_SERVICE_ISSUER = learning;
    delete process.env.AUTH_OPERATIONS_SERVICE_ISSUER;
    delete process.env.AUTH_MARKETPLACE_SERVICE_ISSUER;
    delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    delete process.env.AUTH_ADMIN_BFF_ISSUER;
    try {
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(DatabaseService)
        .useValue({})
        .overrideProvider(AssertionKeysService)
        .useValue({
          validate: (token: string) =>
            validateServiceAssertion(
              token,
              new Map([
                [
                  learning,
                  {
                    issuer: learning,
                    subject: learning,
                    audience: auth,
                    keys: new Map([['learning', keys.publicKey]]),
                  },
                ],
              ]),
            ),
        })
        .overrideProvider(AssertionReplayService)
        .useValue({ consume })
        .overrideProvider(AccessSigningKeyService)
        .useValue({
          verifyMarketplaceToken: (token: string) =>
            verifyMarketplaceAccessToken(token, auth, signingKey),
        })
        .overrideProvider(MarketplaceSessionStateService)
        .useValue({ checkVerifiedClaims: state })
        .compile();
      app = module.createNestApplication();
      configureHttp(app);
      await app.init();
    } finally {
      names.forEach((name, index) => {
        if (previous[index] === undefined) delete process.env[name];
        else process.env[name] = previous[index];
      });
    }
  });
  beforeEach(() => {
    used.clear();
    state.mockReset().mockResolvedValue({
      status: 'ACTIVE',
      accountId: account,
      sessionId: session,
    });
    // In-memory replay double. PostgreSQL replay constraints are covered by integration checks.
    consume.mockReset().mockImplementation((issuer: string, jti: string) => {
      const identity = issuer + ':' + jti;
      if (used.has(identity))
        throw new UnauthorizedException({ code: 'SERVICE_AUTH_INVALID' });
      used.add(identity);
      return Promise.resolve();
    });
  });
  afterAll(async () => {
    await app?.close();
  });

  const check = (token = assertion(), accessToken = userToken()) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', 'Bearer ' + token)
      .send({ accessToken });

  it('accepts the Learning identity with distinct service and user audiences', async () => {
    await check().expect('Cache-Control', 'no-store').expect(200);
    expect(consume).toHaveBeenCalledTimes(1);
    expect(state).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: account,
        sid: session,
        aud: 'marketplace',
      }),
    );
  });

  it('rejects replay but permits a retry with a fresh service assertion', async () => {
    const token = assertion();
    await check(token).expect(200);
    await check(token).expect(401, { code: 'SERVICE_AUTH_INVALID' });
    await check().expect(200);
    expect(state).toHaveBeenCalledTimes(2);
  });

  it.each([
    { iss: 'untrusted' },
    { sub: 'wrong-subject' },
    { aud: 'marketplace' },
    { exp: 0 },
    { jti: 'bad' },
  ])(
    'rejects invalid service claims %o before session lookup',
    async (overrides) => {
      const result = await check(assertion(overrides)).expect(401);
      expect(result.body as unknown).toMatchObject({
        code: 'SERVICE_AUTH_INVALID',
      });
      expect(consume).not.toHaveBeenCalled();
      expect(state).not.toHaveBeenCalled();
    },
  );

  it('rejects a forged service signature and wrong user audience', async () => {
    const result = await check(assertion().replace(/\.[^.]+$/, '.AAAA')).expect(
      401,
    );
    expect(result.body as unknown).toMatchObject({
      code: 'SERVICE_AUTH_INVALID',
    });
    await check(assertion(), userToken({ aud: auth })).expect(401);
    expect(state).not.toHaveBeenCalled();
  });

  it('preserves separate invalid-session and unavailable-state responses', async () => {
    state.mockRejectedValueOnce(
      new UnauthorizedException({ code: 'SESSION_INVALID' }),
    );
    await check().expect(401, { code: 'SESSION_INVALID' });
    state.mockRejectedValueOnce(
      new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' }),
    );
    await check().expect(503, { code: 'AUTH_UNAVAILABLE' });
    consume.mockRejectedValueOnce(
      new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' }),
    );
    await check().expect(503, { code: 'AUTH_UNAVAILABLE' });
  });
});
