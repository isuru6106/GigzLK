import { decodeCompactAssertion } from '../service-auth/assertion-compact';
import { parseAssertionJson } from '../service-auth/assertion-json';
import {
  AccessVerificationRing,
  loadAccessVerificationRing,
} from './access-verification-ring';
import { UnauthorizedException, Injectable } from '@nestjs/common';
import type { AccessSigningKey } from './access-signing-key';
import { loadAccessSigningKey } from './access-signing-key-config';
import type { MarketplaceAccessClaimsInput } from './marketplace-access-claims';
import {
  signMarketplaceAccessToken,
  type SignedMarketplaceAccessToken,
} from './sign-marketplace-access-token';

import { verifyMarketplaceAccessToken } from './verify-marketplace-access-token';

@Injectable()
export class AccessSigningKeyService {
  private readonly signingKey: AccessSigningKey | undefined;

  private readonly verificationRing: AccessVerificationRing | undefined;

  constructor() {
    const config = {
      kid: process.env.AUTH_ACCESS_SIGNING_KID,
      privateKeyFile: process.env.AUTH_ACCESS_PRIVATE_KEY_FILE,
      publicKeyFile: process.env.AUTH_ACCESS_PUBLIC_KEY_FILE,
    };

    const isConfigured = Object.values(config).some(
      (value) => value !== undefined,
    );

    this.signingKey = isConfigured ? loadAccessSigningKey(config) : undefined;
    const ringFile = process.env.AUTH_ACCESS_VERIFICATION_KEYS_FILE;
    if (ringFile !== undefined) {
      if (!this.signingKey)
        throw Error(
          'Access signing key required for isolated verification ring',
        );
      this.verificationRing = loadAccessVerificationRing(
        ringFile,
        this.signingKey,
      );
    }
  }

  private assertRingProfile() {
    if (
      this.verificationRing &&
      !['test', 'development'].includes(process.env.NODE_ENV ?? '')
    )
      throw Error('Isolated verification ring unavailable');
  }
  verifyMarketplaceToken(token: string) {
    this.assertRingProfile();
    let key: Pick<AccessSigningKey, 'kid' | 'publicKey'> | undefined =
      this.signingKey;
    if (this.verificationRing) {
      try {
        key = this.verificationRing.select(
          parseAssertionJson(decodeCompactAssertion(token).headerJson).kid,
        );
        if (!key) throw Error();
      } catch {
        throw new UnauthorizedException({
          code: 'SESSION_INVALID',
          message: 'The session is invalid.',
        });
      }
    }
    return verifyMarketplaceAccessToken(
      token,
      process.env.AUTH_ACCESS_TOKEN_ISSUER,
      key,
    );
  }

  getPublicJwks() {
    if (!this.signingKey) {
      throw new Error('Access-token discovery is unavailable.');
    }

    this.assertRingProfile();
    const keys = this.verificationRing?.publicKeys() ?? [this.signingKey];
    return {
      keys: keys.map((key) => {
        const jwk = key.publicKey.export({ format: 'jwk' });
        if (
          jwk.kty !== 'RSA' ||
          typeof jwk.n !== 'string' ||
          typeof jwk.e !== 'string'
        )
          throw Error('Access-token discovery unavailable');
        return {
          kty: 'RSA',
          use: 'sig',
          alg: 'RS256',
          kid: key.kid,
          n: jwk.n,
          e: jwk.e,
        };
      }),
    };
  }

  sign(input: MarketplaceAccessClaimsInput): SignedMarketplaceAccessToken {
    if (!this.signingKey) {
      throw new Error('Access-token signing is unavailable.');
    }

    this.assertRingProfile();
    this.verificationRing?.assertCanSign();
    return signMarketplaceAccessToken(input, this.signingKey);
  }
}
