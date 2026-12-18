import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AccessVerificationRing,
  loadAccessVerificationRing,
} from './access-verification-ring';
import { AccessSigningKeyService } from './access-signing-key.service';
import { signMarketplaceAccessToken } from './sign-marketplace-access-token';

describe('isolated dual-key access rotation', () => {
  const current = {
    kid: 'current',
    ...generateKeyPairSync('rsa', { modulusLength: 2048 }),
  };
  const old = {
    kid: 'retiring',
    ...generateKeyPairSync('rsa', { modulusLength: 2048 }),
  };
  const published = Date.parse('2026-12-18T00:00:00.000Z');
  it('publishes two public keys, waits full cache lifetime and retires at token lifetime without leeway', () => {
    const ring = new AccessVerificationRing(current, old, published, published);
    expect(ring.publicKeys(published).map((k) => k.kid)).toEqual([
      'current',
      'retiring',
    ]);
    expect(ring.publicKeys(published).every((k) => !('privateKey' in k))).toBe(
      true,
    );
    expect(() => ring.assertCanSign(published + 299999)).toThrow();
    ring.assertCanSign(published + 300000);
    expect(ring.select('retiring', published + 599999)?.kid).toBe('retiring');
    expect(ring.select('retiring', published + 600000)).toBeUndefined();
    expect(ring.select('unknown', published + 300000)).toBeUndefined();
  });
  it('rejects duplicate kid, duplicate key and inconsistent retirement chronology', () => {
    expect(
      () =>
        new AccessVerificationRing(
          current,
          { ...old, kid: current.kid },
          published,
          published,
        ),
    ).toThrow();
    expect(
      () =>
        new AccessVerificationRing(
          current,
          { ...current, kid: 'other' },
          published,
          published,
        ),
    ).toThrow();
    expect(
      () => new AccessVerificationRing(current, old, published, published + 1),
    ).toThrow();
  });
  it('uses real signature verification for current/retiring tokens and never exposes private material', () => {
    const names = [
      'NODE_ENV',
      'AUTH_ACCESS_SIGNING_KID',
      'AUTH_ACCESS_PRIVATE_KEY_FILE',
      'AUTH_ACCESS_PUBLIC_KEY_FILE',
      'AUTH_ACCESS_TOKEN_ISSUER',
      'AUTH_ACCESS_VERIFICATION_KEYS_FILE',
    ];
    const saved = new Map(names.map((n) => [n, process.env[n]]));
    const dir = mkdtempSync(join(tmpdir(), 'gigzlk-ring-test-'));
    const now = published + 300000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      process.env.NODE_ENV = 'test';
      process.env.AUTH_ACCESS_SIGNING_KID = current.kid;
      process.env.AUTH_ACCESS_PRIVATE_KEY_FILE = join(dir, 'private.pem');
      process.env.AUTH_ACCESS_PUBLIC_KEY_FILE = join(dir, 'public.pem');
      process.env.AUTH_ACCESS_TOKEN_ISSUER = 'urn:test:access';
      process.env.AUTH_ACCESS_VERIFICATION_KEYS_FILE = join(dir, 'ring.json');
      writeFileSync(
        process.env.AUTH_ACCESS_PRIVATE_KEY_FILE,
        current.privateKey.export({ format: 'pem', type: 'pkcs8' }),
      );
      writeFileSync(
        process.env.AUTH_ACCESS_PUBLIC_KEY_FILE,
        current.publicKey.export({ format: 'pem', type: 'spki' }),
      );
      const oldFile = join(dir, 'old-public.pem');
      writeFileSync(
        oldFile,
        old.publicKey.export({ format: 'pem', type: 'spki' }),
      );
      writeFileSync(
        process.env.AUTH_ACCESS_VERIFICATION_KEYS_FILE,
        JSON.stringify({
          version: 1,
          publishedAt: new Date(published).toISOString(),
          lastSignedAt: new Date(published).toISOString(),
          retiringKid: old.kid,
          retiringPublicKeyFile: oldFile,
        }),
      );
      const service = new AccessSigningKeyService();
      const input = {
        issuer: 'urn:test:access',
        accountId: '11111111-1111-4111-8111-111111111111',
        sessionId: '22222222-2222-4222-8222-222222222222',
        sessionExpiresAt: new Date(published + 1800000),
        authenticatedAt: new Date(published),
      };
      const fresh = service.sign(input).accessToken,
        previous = signMarketplaceAccessToken(
          input,
          old,
          published,
        ).accessToken;
      expect(
        (
          JSON.parse(
            Buffer.from(fresh.split('.')[0], 'base64url').toString(),
          ) as { kid: unknown }
        ).kid,
      ).toBe('current');
      expect(service.verifyMarketplaceToken(fresh).sub).toBe(input.accountId);
      expect(service.verifyMarketplaceToken(previous).sub).toBe(
        input.accountId,
      );
      const unknown = signMarketplaceAccessToken(
        input,
        { ...old, kid: 'unknown' },
        published,
      ).accessToken;
      expect(() => service.verifyMarketplaceToken(unknown)).toThrow();
      const keys = service.getPublicJwks().keys;
      expect(keys).toHaveLength(2);
      expect(keys.every((k) => !('d' in k) && !('p' in k))).toBe(true);
      clock.mockReturnValue(published + 600000);
      expect(() => service.verifyMarketplaceToken(previous)).toThrow();
      expect(service.getPublicJwks().keys).toHaveLength(1);
      process.env.NODE_ENV = 'production';
      expect(() => new AccessSigningKeyService()).toThrow();
      expect(() => service.sign(input)).toThrow();
    } finally {
      clock.mockRestore();
      for (const [n, v] of saved)
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('malformed/duplicate manifest and private retiring material fail configuration closed', () => {
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    const dir = mkdtempSync(join(tmpdir(), 'gigzlk-ring-bad-'));
    try {
      const file = join(dir, 'ring.json');
      for (const raw of ['{}', '{"version":1,"version":1}']) {
        writeFileSync(file, raw);
        expect(() => loadAccessVerificationRing(file, current)).toThrow();
      }
      const bad = join(dir, 'not-public.pem');
      writeFileSync(
        bad,
        old.privateKey.export({ format: 'pem', type: 'pkcs8' }),
      );
      writeFileSync(
        file,
        JSON.stringify({
          version: 1,
          publishedAt: new Date(published).toISOString(),
          lastSignedAt: new Date(published).toISOString(),
          retiringKid: 'retiring',
          retiringPublicKeyFile: bad,
        }),
      );
      expect(() => loadAccessVerificationRing(file, current)).toThrow();
    } finally {
      if (env === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = env;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
