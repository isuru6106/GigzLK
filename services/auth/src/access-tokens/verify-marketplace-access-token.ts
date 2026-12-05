import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { decodeCompactAssertion } from '../service-auth/assertion-compact';
import { parseAssertionJson } from '../service-auth/assertion-json';
import { verifyAssertionSignature } from '../service-auth/assertion-signature';
import type { AccessSigningKey } from './access-signing-key';

export function verifyMarketplaceAccessToken(
  token: string,
  issuer: string | undefined,
  key: Pick<AccessSigningKey, 'kid' | 'publicKey'> | undefined,
) {
  if (!issuer || issuer.trim() !== issuer || !key) {
    throw new ServiceUnavailableException({
      code: 'AUTH_UNAVAILABLE',
      message: 'Authentication is temporarily unavailable.',
    });
  }

  try {
    const decoded = decodeCompactAssertion(token);
    const header = parseAssertionJson(decoded.headerJson);
    if (
      Object.keys(header).length !== 3 ||
      header.typ !== 'at+jwt' ||
      header.alg !== 'RS256' ||
      header.kid !== key.kid
    ) {
      throw new UnauthorizedException();
    }
    verifyAssertionSignature(
      decoded.signingInput,
      decoded.signature,
      key.publicKey,
    );
    const claims = parseAssertionJson(decoded.payloadJson);
    if (
      claims.iss !== issuer ||
      claims.aud !== 'marketplace' ||
      typeof claims.sub !== 'string' ||
      typeof claims.sid !== 'string' ||
      typeof claims.jti !== 'string' ||
      !/^[0-9a-f]{32}$/.test(claims.jti) ||
      typeof claims.iat !== 'number' ||
      typeof claims.exp !== 'number' ||
      typeof claims.auth_time !== 'number' ||
      !Array.isArray(claims.amr) ||
      claims.amr.length !== 1 ||
      claims.amr[0] !== 'pwd'
    ) {
      throw new UnauthorizedException();
    }

    return {
      sub: claims.sub,
      sid: claims.sid,
      aud: claims.aud,
      iat: claims.iat,
      exp: claims.exp,
      auth_time: claims.auth_time,
    } as const;
  } catch (error) {
    if (error instanceof ServiceUnavailableException) throw error;
    throw new UnauthorizedException({
      code: 'SESSION_INVALID',
      message: 'The session is invalid.',
    });
  }
}
