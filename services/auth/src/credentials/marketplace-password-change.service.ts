import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';

export type MarketplacePasswordChangeBinding = Readonly<{
  accountId: string;
  sessionId: string;
  credentialVersion: number;
  marketplaceAuthGeneration: number;
}>;

@Injectable()
export class MarketplacePasswordChangeAuthority {
  // Independently verify current-password/recent-auth/session/caller/context
  // proof. Body-supplied identifiers or versions are not authority. A future
  // accepting adapter must preserve immutable request-bound identity.
  resolve(proof: unknown): Promise<MarketplacePasswordChangeBinding> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }

  // Revalidate the exact action grant after waits. No external network call
  // under locks is approved; the accepting adapter and assurance policy are open.
  requireCurrentPermission(
    binding: MarketplacePasswordChangeBinding,
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void transaction;
    return Promise.reject(admissionUnavailable());
  }
}

function invalidProof(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'PASSWORD_CHANGE_PROOF_INVALID',
    message: 'Password change proof is invalid.',
  });
}

@Injectable()
export class MarketplacePasswordChangeService {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: MarketplacePasswordChangeAuthority,
  ) {}

  // Internal only. No controller/provider registration, live proof adapter,
  // result receipt, reset flow or future refresh-family invalidation is added.
  async change(
    proof: unknown,
    newPassword: unknown,
  ): Promise<{
    status: 'PASSWORD_CHANGED';
    changedAt: Date;
    revokedSessions: number;
  }> {
    // Match registration's 15..128 character bounds; preserve whitespace and
    // reject malformed UTF-16 rather than silently changing its UTF-8 bytes.
    if (
      typeof newPassword !== 'string' ||
      newPassword.length > 256 ||
      Buffer.from(newPassword, 'utf8').toString('utf8') !== newPassword ||
      Array.from(newPassword).length < 15 ||
      Array.from(newPassword).length > 128
    ) {
      throw new BadRequestException({
        code: 'INVALID_NEW_PASSWORD',
        message: 'New password is invalid.',
      });
    }
    try {
      const resolved = await this.authority.resolve(proof);
      const uuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (
        !resolved ||
        typeof resolved.accountId !== 'string' ||
        typeof resolved.sessionId !== 'string' ||
        !uuid.test(resolved.accountId) ||
        !uuid.test(resolved.sessionId) ||
        ![resolved.credentialVersion, resolved.marketplaceAuthGeneration].every(
          (value) =>
            Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647,
        )
      ) {
        throw admissionUnavailable();
      }
      const binding = Object.freeze({
        accountId: resolved.accountId.toLowerCase(),
        sessionId: resolved.sessionId.toLowerCase(),
        credentialVersion: resolved.credentialVersion,
        marketplaceAuthGeneration: resolved.marketplaceAuthGeneration,
      });

      // Hash before acquiring C/A/S locks. Never persist the plaintext password.
      const passwordHash = await argon2.hash(newPassword, {
        type: argon2.argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      });
      return await this.database.client.$transaction(async (transaction) => {
        await lockAdmissionControl(transaction);
        const accounts = await transaction.$queryRaw<
          {
            id: string;
            credentialVersion: number;
            marketplaceAuthGeneration: number;
          }[]
        >`
          SELECT "id", "credentialVersion", "marketplaceAuthGeneration" FROM "Account"
          WHERE "id" = ${binding.accountId}::uuid FOR UPDATE
        `;
        const account = accounts[0];
        if (
          !account ||
          account.credentialVersion !== binding.credentialVersion ||
          account.marketplaceAuthGeneration !==
            binding.marketplaceAuthGeneration
        )
          throw invalidProof();
        if (
          account.credentialVersion >= 2_147_483_647 ||
          account.marketplaceAuthGeneration >= 2_147_483_647
        ) {
          throw admissionUnavailable();
        }
        const sessions = await transaction.$queryRaw<
          { id: string; audience: string }[]
        >`
          SELECT "id", "audience" FROM "AuthSession"
          WHERE "accountId" = ${binding.accountId}::uuid ORDER BY "id" FOR UPDATE
        `;
        // Password identity is global: do not silently leave future Admin/other
        // audiences valid without an agreed cross-audience security policy.
        if (sessions.some((session) => session.audience !== 'MARKETPLACE'))
          throw admissionUnavailable();
        if (!sessions.some((session) => session.id === binding.sessionId))
          throw invalidProof();
        await this.authority.requireCurrentPermission(binding, transaction);
        const result = await transaction.$queryRaw<
          { changedAt: Date | null; revokedSessions: number }[]
        >`
          WITH stamp AS MATERIALIZED (SELECT clock_timestamp()::timestamptz(3) AS "now"),
          eligible AS MATERIALIZED (
            SELECT stamp."now" FROM "AuthSession" s
            JOIN "Account" a ON a."id" = s."accountId" CROSS JOIN stamp
            WHERE s."id" = ${binding.sessionId}::uuid AND a."id" = ${binding.accountId}::uuid
              AND s."audience" = 'MARKETPLACE' AND s."revokedAt" IS NULL
              AND s."expiresAt" > stamp."now" AND a."status" = 'ACTIVE' AND a."emailVerifiedAt" IS NOT NULL
              AND a."credentialVersion" = ${binding.credentialVersion}
              AND a."marketplaceAuthGeneration" = ${binding.marketplaceAuthGeneration}
          ), changed AS (
            UPDATE "Account" a SET "passwordHash" = ${passwordHash},
              "credentialVersion" = a."credentialVersion" + 1,
              "marketplaceAuthGeneration" = a."marketplaceAuthGeneration" + 1,
              "updatedAt" = eligible."now"
            FROM eligible WHERE a."id" = ${binding.accountId}::uuid
              AND a."credentialVersion" < 2147483647 AND a."marketplaceAuthGeneration" < 2147483647
            RETURNING a."id"
          ), revoked AS (
            UPDATE "AuthSession" s SET "revokedAt" = eligible."now" FROM eligible, changed
            WHERE s."accountId" = ${binding.accountId}::uuid
              AND s."audience" = 'MARKETPLACE' AND s."revokedAt" IS NULL RETURNING s."id"
          )
          SELECT (SELECT "now" FROM eligible) AS "changedAt",
                 (SELECT count(*)::integer FROM revoked) AS "revokedSessions"
        `;
        const row = result[0];
        if (!row || row.changedAt === null) throw invalidProof();
        if (
          !(row.changedAt instanceof Date) ||
          !Number.isSafeInteger(row.changedAt.getTime()) ||
          !Number.isSafeInteger(row.revokedSessions) ||
          row.revokedSessions < 1
        )
          throw admissionUnavailable();
        return {
          status: 'PASSWORD_CHANGED' as const,
          changedAt: row.changedAt,
          revokedSessions: row.revokedSessions,
        };
      });
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof UnauthorizedException
      )
        throw error;
      // Commit acknowledgement may be uncertain: no automatic retry or rollback claim.
      throw admissionUnavailable();
    }
  }
}
