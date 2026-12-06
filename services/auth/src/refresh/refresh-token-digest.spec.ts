import { createHash } from 'node:crypto';
import {
  digestRefreshToken,
  REFRESH_DIGEST_VERSION,
} from './refresh-token-digest';

const token = `gr1.${'A'.repeat(43)}`;

describe('versioned refresh token digest', () => {
  it.each([
    [token, '7b37d22bfd79a874d3c43d82244cbad3c04b7c4cf746c40a89d84865e67f3f8e'],
    [
      'gr1.AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8',
      '9c89b9d4c7df5447233cf8c682494cee99e66ca3a52d80a05c7236398a7dbbc4',
    ],
  ])('matches a fixed SHA-256 protocol vector %#', (input, expected) => {
    const result = digestRefreshToken(input);
    expect(result).toEqual({ version: 'gr1-sha256-v1', digest: expected });
    expect(result?.version).toBe(REFRESH_DIGEST_VERSION);
    expect(result?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(result!)).toEqual(['version', 'digest']);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('separates the refresh purpose, delimiter, version and exact token bytes', () => {
    const result = digestRefreshToken(token)!;
    const hash = (value: string) =>
      createHash('sha256').update(value).digest('hex');
    for (const other of [
      token,
      `gigzlk.marketplace.refresh.v1${token}`,
      `gigzlk.marketplace.refresh.v1\0${token.slice(4)}`,
      `gigzlk.marketplace.refresh.v2\0${token}`,
      `gigzlk.marketplace.login.v1\0${token}`,
    ]) {
      expect(result.digest).not.toBe(hash(other));
    }
    expect(digestRefreshToken(token)).toEqual(result);
    const different = `gr1.${Buffer.alloc(32, 255).toString('base64url')}`;
    expect(digestRefreshToken(different)?.digest).not.toBe(result.digest);
  });

  it.each([
    undefined,
    null,
    1,
    {},
    Buffer.alloc(32),
    '',
    'A'.repeat(100_000),
    token.slice(4),
    token.replace('gr1.', 'gr2.'),
    token.replace('gr1.', 'GR1.'),
    token.slice(0, -1),
    `${token}A`,
    `${token}=`,
    ` ${token}`,
    `${token}\n`,
    `gr1.${'A'.repeat(42)}B`,
    `gr1.+${'A'.repeat(42)}`,
    `gr1./${'A'.repeat(42)}`,
  ])(
    'rejects malformed or noncanonical input without returning a digest %#',
    (input) => {
      expect(digestRefreshToken(input)).toBeNull();
    },
  );
});
