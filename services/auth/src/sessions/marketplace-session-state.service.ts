import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { MarketplaceAccessClaims } from '../access-tokens/marketplace-access-claims';
import { DatabaseService } from '../database.service';

type VerifiedClaims = Readonly<
  Pick<
    MarketplaceAccessClaims,
    'sub' | 'sid' | 'aud' | 'iat' | 'exp' | 'auth_time'
  >
>;

type CurrentSession = {
  accountId: string;
  sessionId: string;
  sessionExpiresAt: Date;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'SESSION_INVALID',
    message: 'The session is invalid.',
  });
}

function numericDate(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

@Injectable()
export class MarketplaceSessionStateService {
  constructor(private readonly database: DatabaseService) {}

  // Only an Auth token verification boundary may supply these claims.
  async checkVerifiedClaims(proof: VerifiedClaims) {
    if (!proof) throw invalid();
    const { sub, sid, aud, iat, exp, auth_time: authenticatedAt } = proof;
    if (
      aud !== 'marketplace' ||
      typeof sub !== 'string' ||
      !uuidPattern.test(sub) ||
      typeof sid !== 'string' ||
      !uuidPattern.test(sid) ||
      !numericDate(iat) ||
      !numericDate(exp) ||
      !numericDate(authenticatedAt) ||
      exp <= iat ||
      exp - iat > 600 ||
      authenticatedAt > iat
    ) {
      throw invalid();
    }

    let sessions: CurrentSession[];
    try {
      sessions = await this.database.client.$queryRaw<CurrentSession[]>`
        SELECT a."id" AS "accountId", s."id" AS "sessionId",
               s."expiresAt" AS "sessionExpiresAt"
        FROM "AuthSession" s
        JOIN "Account" a ON a."id" = s."accountId"
        CROSS JOIN (SELECT clock_timestamp() AS "now") clock
        WHERE s."id" = ${sid}::uuid
          AND a."id" = ${sub}::uuid
          AND s."audience" = 'MARKETPLACE'
          AND s."revokedAt" IS NULL
          AND s."expiresAt" > clock."now"
          AND a."status" = 'ACTIVE'
          AND a."emailVerifiedAt" IS NOT NULL
          AND floor(extract(epoch FROM s."authenticatedAt")) = ${authenticatedAt}::bigint
          AND ${iat}::bigint <= floor(extract(epoch FROM clock."now")) + 5
          AND ${exp}::bigint > floor(extract(epoch FROM clock."now"))
          AND ${exp}::bigint <= floor(extract(epoch FROM s."expiresAt"))
      `;
    } catch {
      throw new ServiceUnavailableException({
        code: 'AUTH_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      });
    }

    const session = sessions[0];
    if (!session) throw invalid();
    return {
      status: 'ACTIVE' as const,
      ...session,
      audience: 'marketplace' as const,
      authenticationMethods: ['PASSWORD'] as const,
    };
  }
}
