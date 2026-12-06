import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from './auth-admission-lock';

export type MarketplaceRevocationBinding = Readonly<{
  accountId: string;
  sessionId: string;
}>;

@Injectable()
export class MarketplaceSessionRevocationAuthority {
  // A future accepting adapter must keep immutable admitted-caller/context
  // authority request-bound, not in mutable state shared across requests.
  // Must derive identity from independently verified proof, never body IDs.
  resolve(proof: unknown): Promise<MarketplaceRevocationBinding> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }

  // Exact Marketplace action grant, checked after locks. A future adapter must
  // be bounded and transaction-compatible; no external network call is approved.
  requireCurrentPermission(
    binding: MarketplaceRevocationBinding,
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void transaction;
    return Promise.reject(admissionUnavailable());
  }
}

function invalidSession(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'SESSION_INVALID',
    message: 'The session is invalid.',
  });
}

@Injectable()
export class MarketplaceSessionRevocationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: MarketplaceSessionRevocationAuthority,
  ) {}

  // Internal primitive only: no controller/provider wiring or result-replay claim.
  // This revokes existing Marketplace sessions, not future refresh-family rows.
  async revoke(proof: unknown): Promise<{
    status: 'MARKETPLACE_SESSIONS_REVOKED';
    revokedAt: Date;
    revokedSessions: number;
  }> {
    try {
      const resolved = await this.authority.resolve(proof);
      const uuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (
        !resolved ||
        typeof resolved.accountId !== 'string' ||
        typeof resolved.sessionId !== 'string' ||
        !uuid.test(resolved.accountId) ||
        !uuid.test(resolved.sessionId)
      ) {
        throw admissionUnavailable();
      }
      const binding = Object.freeze({
        accountId: resolved.accountId.toLowerCase(),
        sessionId: resolved.sessionId.toLowerCase(),
      });

      return await this.database.client.$transaction(async (transaction) => {
        await lockAdmissionControl(transaction);
        // No attempt locks are requested: C serializes existing session writers.
        // No T-after-A edge is introduced. Other/security writers need own review.
        const accounts = await transaction.$queryRaw<
          { id: string; marketplaceAuthGeneration: number }[]
        >`
          SELECT "id", "marketplaceAuthGeneration" FROM "Account"
          WHERE "id" = ${binding.accountId}::uuid FOR UPDATE
        `;
        if (accounts.length !== 1) throw invalidSession();
        const generation = accounts[0].marketplaceAuthGeneration;
        if (
          !Number.isSafeInteger(generation) ||
          generation < 1 ||
          generation >= 2_147_483_647
        ) {
          throw admissionUnavailable();
        }
        const sessions = await transaction.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "AuthSession"
          WHERE "accountId" = ${binding.accountId}::uuid AND "audience" = 'MARKETPLACE'
          ORDER BY "id" FOR UPDATE
        `;
        if (!sessions.some((session) => session.id === binding.sessionId)) {
          throw invalidSession();
        }
        await this.authority.requireCurrentPermission(binding, transaction);

        // One database timestamp and final statement-time initiating-session
        // eligibility. Equality is expired. This is not physical-COMMIT timing.
        const result = await transaction.$queryRaw<
          { revokedAt: Date | null; revokedSessions: number }[]
        >`
          WITH stamp AS MATERIALIZED (SELECT clock_timestamp()::timestamptz(3) AS "now"),
          eligible AS MATERIALIZED (
            SELECT stamp."now" FROM "AuthSession" s
            JOIN "Account" a ON a."id" = s."accountId" CROSS JOIN stamp
            WHERE s."id" = ${binding.sessionId}::uuid
              AND a."id" = ${binding.accountId}::uuid
              AND s."audience" = 'MARKETPLACE' AND s."revokedAt" IS NULL
              AND s."expiresAt" > stamp."now"
              AND a."status" = 'ACTIVE' AND a."emailVerifiedAt" IS NOT NULL
          ), fenced AS (
            UPDATE "Account" a
            SET "marketplaceAuthGeneration" = a."marketplaceAuthGeneration" + 1,
                "updatedAt" = eligible."now"
            FROM eligible WHERE a."id" = ${binding.accountId}::uuid
              AND a."marketplaceAuthGeneration" < 2147483647
            RETURNING a."id"
          ), changed AS (
            UPDATE "AuthSession" s SET "revokedAt" = eligible."now"
            FROM eligible, fenced
            WHERE s."accountId" = ${binding.accountId}::uuid
              AND s."audience" = 'MARKETPLACE' AND s."revokedAt" IS NULL
            RETURNING s."id"
          )
          SELECT (SELECT "now" FROM eligible) AS "revokedAt",
                 (SELECT count(*)::integer FROM changed) AS "revokedSessions"
        `;
        const row = result[0];
        if (!row || row.revokedAt === null) throw invalidSession();
        if (
          !(row.revokedAt instanceof Date) ||
          !Number.isSafeInteger(row.revokedAt.getTime()) ||
          !Number.isSafeInteger(row.revokedSessions) ||
          row.revokedSessions < 1
        ) {
          throw admissionUnavailable();
        }
        return {
          status: 'MARKETPLACE_SESSIONS_REVOKED' as const,
          revokedAt: row.revokedAt,
          revokedSessions: row.revokedSessions,
        };
      });
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }
      // Includes uncertain commit acknowledgement; never claim rollback/success.
      throw admissionUnavailable();
    }
  }
}
