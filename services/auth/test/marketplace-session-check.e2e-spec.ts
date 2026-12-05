import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AccessSigningKeyService } from '../src/access-tokens/access-signing-key.service';
import { signMarketplaceAccessToken } from '../src/access-tokens/sign-marketplace-access-token';
import { verifyMarketplaceAccessToken } from '../src/access-tokens/verify-marketplace-access-token';
import { configureHttp } from '../src/configure-http';
import { DatabaseService } from '../src/database.service';
import { AssertionKeysService } from '../src/service-auth/assertion-keys.service';
import { AssertionReplayService } from '../src/service-auth/assertion-replay.service';
import { MarketplaceSessionStateService } from '../src/sessions/marketplace-session-state.service';

describe('Private Marketplace session check (e2e)', () => {
  const route = '/internal/v1/auth/session/check';
  const issuer = 'urn:gigzlk:test:auth';
  const marketplaceCaller = 'urn:gigzlk:test:marketplace';
  const adminCaller = 'urn:gigzlk:test:admin';
  const accountId = '11111111-1111-4111-8111-111111111111';
  const sessionId = '22222222-2222-4222-8222-222222222222';
  const signingKey = {
    kid: 'current',
    ...generateKeyPairSync('rsa', { modulusLength: 2048 }),
  };
  const validateCaller = jest.fn();
  const consume = jest.fn();
  const checkVerifiedClaims = jest.fn();
  let app: INestApplication<App>;
  let token: string;
  let now: number;

  beforeAll(async () => {
    const previousMarketplace = process.env.AUTH_MARKETPLACE_BFF_ISSUER;
    const previousAdmin = process.env.AUTH_ADMIN_BFF_ISSUER;
    process.env.AUTH_MARKETPLACE_BFF_ISSUER = marketplaceCaller;
    process.env.AUTH_ADMIN_BFF_ISSUER = adminCaller;
    try {
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(DatabaseService)
        .useValue({})
        .overrideProvider(AssertionKeysService)
        .useValue({ validate: validateCaller })
        .overrideProvider(AssertionReplayService)
        .useValue({ consume })
        .overrideProvider(AccessSigningKeyService)
        .useValue({
          verifyMarketplaceToken: (proof: string) =>
            verifyMarketplaceAccessToken(proof, issuer, signingKey),
        })
        .overrideProvider(MarketplaceSessionStateService)
        .useValue({ checkVerifiedClaims })
        .compile();
      app = module.createNestApplication();
      configureHttp(app);
      await app.init();
    } finally {
      if (previousMarketplace === undefined)
        delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;
      else process.env.AUTH_MARKETPLACE_BFF_ISSUER = previousMarketplace;
      if (previousAdmin === undefined) delete process.env.AUTH_ADMIN_BFF_ISSUER;
      else process.env.AUTH_ADMIN_BFF_ISSUER = previousAdmin;
    }
  });

  beforeEach(() => {
    jest.resetAllMocks();
    now = Math.floor(Date.now() / 1000);
    validateCaller.mockReturnValue({
      issuer: marketplaceCaller,
      jti: 'a'.repeat(32),
      issuedAt: now,
      expiresAt: now + 30,
    });
    checkVerifiedClaims.mockResolvedValue({
      status: 'ACTIVE',
      accountId,
      sessionId,
    });
    token = signMarketplaceAccessToken(
      {
        issuer,
        accountId,
        sessionId,
        sessionExpiresAt: new Date((now + 120) * 1000),
        authenticatedAt: new Date((now - 30) * 1000),
      },
      signingKey,
      now * 1000,
    ).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  function post() {
    return request(app.getHttpServer())
      .post(route)
      .set('Authorization', 'Bearer a.b.c');
  }

  it('admits the caller, verifies the access token and derives lookup claims', async () => {
    await post()
      .send({ accessToken: token })
      .expect('Cache-Control', 'no-store')
      .expect(200, { status: 'ACTIVE', accountId, sessionId });
    expect(consume).toHaveBeenCalledWith(
      marketplaceCaller,
      'a'.repeat(32),
      new Date((now + 30) * 1000),
    );
    expect(checkVerifiedClaims).toHaveBeenCalledWith({
      sub: accountId,
      sid: sessionId,
      aud: 'marketplace',
      iat: now,
      exp: now + 120,
      auth_time: now - 30,
    });
  });

  it('denies missing or wrong-audience service authentication before lookup', async () => {
    await request(app.getHttpServer())
      .post(route)
      .send({ accessToken: token })
      .expect('Cache-Control', 'no-store')
      .expect(401);
    validateCaller.mockReturnValue({
      issuer: adminCaller,
      jti: 'b'.repeat(32),
      issuedAt: now,
      expiresAt: now + 30,
    });
    await post().send({ accessToken: token }).expect(403);
    expect(consume).not.toHaveBeenCalled();
    expect(checkVerifiedClaims).not.toHaveBeenCalled();
  });

  it('rejects a forged signature and body-supplied IDs before lookup', async () => {
    await post()
      .send({ accessToken: token.replace(/\.[^.]+$/, '.AAAA') })
      .expect(401);
    await post().send({ accessToken: token, accountId }).expect(401);
    expect(checkVerifiedClaims).not.toHaveBeenCalled();
  });

  it('preserves inactive-session errors and rejects route aliases', async () => {
    checkVerifiedClaims.mockRejectedValueOnce(
      new UnauthorizedException({ code: 'SESSION_INVALID' }),
    );
    await post()
      .send({ accessToken: token })
      .expect('Cache-Control', 'no-store')
      .expect(401, { code: 'SESSION_INVALID' });
    await request(app.getHttpServer())
      .post(route + '?alias=1')
      .expect(404);
    expect(checkVerifiedClaims).toHaveBeenCalledTimes(1);
  });
});
