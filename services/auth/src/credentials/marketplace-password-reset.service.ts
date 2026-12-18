import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';
import { assertNewPassword, hashNewPassword } from './new-password';
import {
  createPasswordResetProof,
  digestPasswordResetProof,
} from './password-reset-proof';

type ResetIssuer = Readonly<{ callerIssuer: string }>;
type ResetIssue = ResetIssuer &
  Readonly<{ accountId: string; expiresAt: Date }>;
type ResetTarget = Readonly<{ accountId: string; proofId: string }>;

@Injectable()
export class MarketplacePasswordResetAuthority {
  // Explicit expiry and independently resolved identity. No production TTL,
  // account-enumeration, notification or caller/context contract is approved.
  resolveIssue(proof: unknown): Promise<ResetIssue> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }
  requireIssuePermission(
    binding: ResetIssue,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void tx;
    return Promise.reject(admissionUnavailable());
  }
  resolveConsumption(proof: unknown): Promise<ResetIssuer> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }
  requireConsumptionPermission(
    caller: ResetIssuer,
    target: ResetTarget,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    void caller;
    void target;
    void tx;
    return Promise.reject(admissionUnavailable());
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function issuer(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 255 ||
    Array.from(value).some(
      (char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127,
    )
  )
    throw admissionUnavailable();
  return value;
}
function invalid(): BadRequestException {
  return new BadRequestException({
    code: 'PASSWORD_RESET_PROOF_INVALID',
    message: 'Password reset proof is invalid.',
  });
}

@Injectable()
export class MarketplacePasswordResetService {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: MarketplacePasswordResetAuthority,
  ) {}

  // Token leaves Auth only in this confirmed internal return, never durable
  // records/logs/outboxes. Lost issue acknowledgement is uncertain, not retryable
  // authorization. No live adapter/controller or delivery mechanism is mounted.
  async issue(
    proof: unknown,
  ): Promise<{ proofId: string; token: string; expiresAt: Date }> {
    try {
      const resolved = await this.authority.resolveIssue(proof);
      if (
        !resolved ||
        typeof resolved.accountId !== 'string' ||
        !uuid.test(resolved.accountId) ||
        !(resolved.expiresAt instanceof Date) ||
        !Number.isSafeInteger(resolved.expiresAt.getTime())
      )
        throw admissionUnavailable();
      const expiresAtMs = resolved.expiresAt.getTime();
      const binding = Object.freeze({
        accountId: resolved.accountId.toLowerCase(),
        callerIssuer: issuer(resolved.callerIssuer),
        expiresAt: new Date(expiresAtMs),
      });
      const token = createPasswordResetProof(),
        digest = digestPasswordResetProof(token)!;
      return await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id"=${binding.accountId}::uuid FOR UPDATE`;
        await this.authority.requireIssuePermission(binding, tx);
        // Date itself is mutable even inside a frozen object. Keep the resolved
        // deadline independent of adapter mutation during permission checks.
        if (binding.expiresAt.getTime() !== expiresAtMs)
          throw admissionUnavailable();
        const expiresAt = new Date(expiresAtMs);
        const id = randomUUID();
        const rows = await tx.$queryRaw<{ id: string; expiresAt: Date }[]>`
          WITH stamp AS MATERIALIZED (SELECT clock_timestamp()::timestamptz(3) AS "now")
          INSERT INTO "PasswordResetProof" ("id","accountId","callerIssuer","emailNormalized","digestVersion","digest",
            "issuedCredentialVersion","issuedMarketplaceGeneration","createdAt","expiresAt")
          SELECT ${id}::uuid,a."id",${binding.callerIssuer},a."emailNormalized",${digest.version},${digest.digest},
            a."credentialVersion",a."marketplaceAuthGeneration",stamp."now",${expiresAt}::timestamptz
          FROM "Account" a CROSS JOIN stamp WHERE a."id"=${binding.accountId}::uuid
            AND a."status"='ACTIVE' AND a."emailVerifiedAt" IS NOT NULL AND ${expiresAt}::timestamptz > stamp."now"
            AND a."credentialVersion" < 2147483647 AND a."marketplaceAuthGeneration" < 2147483647
          RETURNING "id","expiresAt"
        `;
        if (rows.length !== 1) throw admissionUnavailable();
        return { proofId: rows[0].id, token, expiresAt: rows[0].expiresAt };
      });
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw admissionUnavailable();
    }
  }

  async consume(
    serviceProof: unknown,
    token: unknown,
    newPassword: unknown,
  ): Promise<{
    status: 'PASSWORD_RESET';
    resetAt: Date;
    revokedSessions: number;
  }> {
    assertNewPassword(newPassword);
    try {
      const resolved = await this.authority.resolveConsumption(serviceProof);
      const caller = Object.freeze({
        callerIssuer: issuer(resolved?.callerIssuer),
      });
      const digest = digestPasswordResetProof(token);
      if (!digest) throw invalid();
      // Discovery is not authorization or a row lock. Derive account from the
      // stored proof; do not take a proof lock before C/account/session locks.
      const discovered =
        await this.database.client.passwordResetProof.findUnique({
          where: {
            digestVersion_digest: {
              digestVersion: digest.version,
              digest: digest.digest,
            },
          },
          select: { id: true, accountId: true, callerIssuer: true },
        });
      if (!discovered || discovered.callerIssuer !== caller.callerIssuer)
        throw invalid();
      const target = Object.freeze({
        accountId: discovered.accountId,
        proofId: discovered.id,
      });
      const passwordHash = await hashNewPassword(newPassword);
      return await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id"=${target.accountId}::uuid FOR UPDATE`;
        const sessions = await tx.$queryRaw<{ id: string; audience: string }[]>`
          SELECT "id","audience" FROM "AuthSession" WHERE "accountId"=${target.accountId}::uuid ORDER BY "id" FOR UPDATE
        `;
        if (sessions.some((session) => session.audience !== 'MARKETPLACE'))
          throw admissionUnavailable();
        const proofs = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "PasswordResetProof" WHERE "id"=${target.proofId}::uuid AND "accountId"=${target.accountId}::uuid FOR UPDATE
        `;
        if (proofs.length !== 1) throw invalid();
        await this.authority.requireConsumptionPermission(caller, target, tx);
        const rows = await tx.$queryRaw<
          {
            resetAt: Date | null;
            changed: number;
            consumed: number;
            revokedSessions: number;
          }[]
        >`
          WITH stamp AS MATERIALIZED (SELECT clock_timestamp()::timestamptz(3) AS "now"),
          eligible AS MATERIALIZED (
            SELECT p."id",stamp."now" FROM "PasswordResetProof" p
            JOIN "Account" a ON a."id"=p."accountId" CROSS JOIN stamp
            WHERE p."id"=${target.proofId}::uuid AND a."id"=${target.accountId}::uuid
              AND p."callerIssuer"=${caller.callerIssuer} AND p."digestVersion"=${digest.version} AND p."digest"=${digest.digest}
              AND p."consumedAt" IS NULL AND p."supersededAt" IS NULL AND p."expiresAt">stamp."now" AND p."createdAt"<=stamp."now"
              AND a."status"='ACTIVE' AND a."emailVerifiedAt" IS NOT NULL AND a."emailNormalized"=p."emailNormalized"
              AND a."credentialVersion"=p."issuedCredentialVersion" AND a."marketplaceAuthGeneration"=p."issuedMarketplaceGeneration"
              AND a."credentialVersion"<2147483647 AND a."marketplaceAuthGeneration"<2147483647
          ), consumed AS (
            UPDATE "PasswordResetProof" p SET "consumedAt"=eligible."now" FROM eligible
            WHERE p."id"=eligible."id" AND p."consumedAt" IS NULL RETURNING p."id"
          ), changed AS (
            UPDATE "Account" a SET "passwordHash"=${passwordHash},"credentialVersion"=a."credentialVersion"+1,
              "marketplaceAuthGeneration"=a."marketplaceAuthGeneration"+1,"updatedAt"=eligible."now"
            FROM eligible,consumed WHERE a."id"=${target.accountId}::uuid RETURNING a."id"
          ), revoked AS (
            UPDATE "AuthSession" s SET "revokedAt"=eligible."now" FROM eligible,changed
            WHERE s."accountId"=${target.accountId}::uuid AND s."audience"='MARKETPLACE' AND s."revokedAt" IS NULL RETURNING s."id"
          ) SELECT (SELECT "now" FROM eligible) AS "resetAt",(SELECT count(*)::integer FROM consumed) AS "consumed",
            (SELECT count(*)::integer FROM changed) AS "changed",(SELECT count(*)::integer FROM revoked) AS "revokedSessions"
        `;
        const row = rows[0];
        if (!row || row.resetAt === null) throw invalid();
        if (
          !(row.resetAt instanceof Date) ||
          !Number.isSafeInteger(row.resetAt.getTime()) ||
          row.consumed !== 1 ||
          row.changed !== 1 ||
          !Number.isSafeInteger(row.revokedSessions) ||
          row.revokedSessions < 0
        )
          throw admissionUnavailable();
        return {
          status: 'PASSWORD_RESET' as const,
          resetAt: row.resetAt,
          revokedSessions: row.revokedSessions,
        };
      });
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      )
        throw error;
      throw admissionUnavailable();
    }
  }
}
