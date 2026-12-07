import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { KeyObject, verify } from 'node:crypto';
import { visit } from 'jsonc-parser';
import type { MarketplacePrincipal } from './marketplace';

export type VerifiedMarketplaceAccess = MarketplacePrincipal & Readonly<{
  sessionId: string;
  expiresAt: number;
  authenticatedAt: number;
}>;

export interface MarketplaceAccessKeys {
  // The host supplies trusted, current keys. Return null only for authoritative absence.
  get(kid: string): Promise<KeyObject | null>;
}

export interface MarketplaceWriteAuthority {
  requireWrite(
    principal: VerifiedMarketplaceAccess,
    operation: 'PUBLISH_JOB' | 'READ_OWN_JOBS' | 'SUBMIT_APPLICATION' | 'READ_APPLICATIONS' | 'WITHDRAW_APPLICATION' | 'REVIEW_APPLICATIONS',
    accessToken?: string,
  ): Promise<void>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalid(): UnauthorizedException {
  return new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Invalid session' });
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE', message: 'Authentication unavailable' });
}

function decode(segment: string, maximum: number): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw invalid();
  const value = Buffer.from(segment, 'base64url');
  if (value.length > maximum || value.toString('base64url') !== segment) {
    throw invalid();
  }
  return value;
}

export function parseStrictJsonObject(bytes: Buffer): Record<string, unknown> {
  try {
    const text = utf8.decode(bytes);
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();

    const keys: Set<string>[] = [];
    visit(text, {
      onObjectBegin: () => { keys.push(new Set<string>()); },
      onObjectProperty: (key) => {
        const object = keys.at(-1);
        if (!object || object.has(key)) throw invalid();
        object.add(key);
      },
      onObjectEnd: () => { keys.pop(); },
      onError: () => { throw invalid(); },
    });
    return value as Record<string, unknown>;
  } catch {
    throw invalid();
  }
}

function numericDate(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export class MarketplaceAccessVerifier {
  constructor(
    private readonly issuer: string,
    private readonly keys: MarketplaceAccessKeys,
  ) {
    if (!issuer || issuer.trim() !== issuer) throw new Error('Invalid Auth issuer configuration');
  }

  async verifyAuthorization(headers: readonly string[]): Promise<VerifiedMarketplaceAccess> {
    if (headers.length !== 1 || headers[0].length > 4103) throw invalid();
    const match = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(headers[0]);
    if (!match || match[0] !== headers[0]) throw invalid();

    const parts = match[1].split('.');
    if (parts.length !== 3) throw invalid();
    const [encodedHeader, encodedClaims, encodedSignature] = parts;
    const header = parseStrictJsonObject(decode(encodedHeader, 512));
    const claims = parseStrictJsonObject(decode(encodedClaims, 2048));
    const signature = decode(encodedSignature, 4096);
    if (Object.keys(header).length !== 3 || header.alg !== 'RS256' ||
        header.typ !== 'at+jwt' || typeof header.kid !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(header.kid)) throw invalid();

    const { sub, sid, jti, iat, exp, auth_time: authenticatedAt, amr } = claims;
    if (claims.iss !== this.issuer || claims.aud !== 'marketplace' ||
        typeof sub !== 'string' || !uuid.test(sub) ||
        typeof sid !== 'string' || !uuid.test(sid) ||
        typeof jti !== 'string' || !/^[0-9a-f]{32}$/.test(jti) ||
        !numericDate(iat) || !numericDate(exp) || !numericDate(authenticatedAt) ||
        exp <= iat || exp - iat > 600 || authenticatedAt > iat ||
        !Array.isArray(amr) || amr.length !== 1 || amr[0] !== 'pwd') throw invalid();

    let key: KeyObject | null;
    try {
      key = await this.keys.get(header.kid);
    } catch {
      throw unavailable();
    }
    if (!key) throw invalid();
    if (key.type !== 'public' || key.asymmetricKeyType !== 'rsa' ||
        (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw unavailable();

    if (!verify('RSA-SHA256', Buffer.from(encodedHeader + '.' + encodedClaims, 'ascii'),
      key, signature)) throw invalid();

    const now = Math.floor(Date.now() / 1000);
    if (iat > now + 5 || now >= exp) throw invalid();
    return Object.freeze({
      accountId: sub.toLowerCase(),
      audience: 'MARKETPLACE',
      sessionId: sid.toLowerCase(),
      expiresAt: exp,
      authenticatedAt,
    });
  }
}
