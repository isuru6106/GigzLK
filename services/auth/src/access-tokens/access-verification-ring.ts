import { isAbsolute } from 'node:path';
import { createPublicKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseAssertionJson } from '../service-auth/assertion-json';
import type { AccessSigningKey } from './access-signing-key';
import { MARKETPLACE_ACCESS_LIFETIME_SECONDS } from './marketplace-access-claims';
export const JWKS_PUBLICATION_LEAD_MS = 300_000;
type PublicKey = Readonly<Pick<AccessSigningKey, 'kid' | 'publicKey'>>;
export class AccessVerificationRing {
  private readonly current: PublicKey;
  private readonly retiring: PublicKey;
  readonly retireAt: number;
  constructor(
    current: PublicKey,
    retiring: PublicKey,
    readonly publishedAt: number,
    lastSignedAt: number,
  ) {
    if (
      ![publishedAt, lastSignedAt].every(
        (v) => Number.isSafeInteger(v) && v >= 0,
      ) ||
      lastSignedAt > publishedAt ||
      ![current.kid, retiring.kid].every((k) =>
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(k),
      ) ||
      current.kid === retiring.kid
    )
      throw Error('Invalid access verification ring');
    for (const k of [current, retiring])
      if (
        k.publicKey.type !== 'public' ||
        k.publicKey.asymmetricKeyType !== 'rsa' ||
        (k.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
      )
        throw Error('Invalid access verification ring');
    if (
      current.publicKey
        .export({ format: 'der', type: 'spki' })
        .equals(retiring.publicKey.export({ format: 'der', type: 'spki' }))
    )
      throw Error('Duplicate access verification key');
    this.current = Object.freeze({
      kid: current.kid,
      publicKey: current.publicKey,
    });
    this.retiring = Object.freeze({
      kid: retiring.kid,
      publicKey: retiring.publicKey,
    });
    this.retireAt = lastSignedAt + MARKETPLACE_ACCESS_LIFETIME_SECONDS * 1000;
    if (
      !Number.isSafeInteger(this.retireAt) ||
      !Number.isSafeInteger(publishedAt + JWKS_PUBLICATION_LEAD_MS)
    )
      throw Error('Invalid key retirement bound');
  }
  publicKeys(now = Date.now()): readonly PublicKey[] {
    if (!Number.isSafeInteger(now) || now < this.publishedAt)
      throw Error('Access verification ring is not yet published');
    return now < this.retireAt ? [this.current, this.retiring] : [this.current];
  }
  select(kid: unknown, now = Date.now()): PublicKey | undefined {
    return this.publicKeys(now).find((k) => k.kid === kid);
  }
  assertCanSign(now = Date.now()): void {
    this.publicKeys(now);
    if (now < this.publishedAt + JWKS_PUBLICATION_LEAD_MS)
      throw Error('Access signing waits for JWKS publication lead');
  }
}
function utc(v: unknown): number {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString() !== v
  )
    throw Error();
  return Date.parse(v);
}
export function loadAccessVerificationRing(
  file: string,
  current: PublicKey,
): AccessVerificationRing {
  try {
    if (
      !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      !file ||
      !isAbsolute(file) ||
      file.trim() !== file
    )
      throw Error();
    // The existing strict decoder bounds this small metadata manifest and rejects duplicate keys.
    const v = parseAssertionJson(readFileSync(file, 'utf8'));
    if (
      Object.keys(v).sort().join() !==
        'lastSignedAt,publishedAt,retiringKid,retiringPublicKeyFile,version' ||
      v.version !== 1 ||
      typeof v.retiringKid !== 'string' ||
      typeof v.retiringPublicKeyFile !== 'string' ||
      !v.retiringPublicKeyFile ||
      !isAbsolute(v.retiringPublicKeyFile) ||
      v.retiringPublicKeyFile.trim() !== v.retiringPublicKeyFile
    )
      throw Error();
    const pem = readFileSync(v.retiringPublicKeyFile, 'utf8');
    if (
      pem.length > 8192 ||
      !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----\r?\n?$/.test(
        pem,
      )
    )
      throw Error();
    const publicKey: KeyObject = createPublicKey(pem);
    const ring = new AccessVerificationRing(
      current,
      { kid: v.retiringKid, publicKey },
      utc(v.publishedAt),
      utc(v.lastSignedAt),
    );
    ring.publicKeys();
    return ring;
  } catch {
    throw Error(
      'Unable to load isolated access verification ring configuration.',
    );
  }
}
