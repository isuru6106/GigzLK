import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';
import {
  createPasswordResetProof,
  digestPasswordResetProof,
} from './password-reset-proof';
export type ResetV1Binding = Readonly<{
  accountId: string;
  callerIssuer: string;
  authorization?: unknown;
}>;
export interface ResetV1Authority {
  resolve(proof: unknown): Promise<ResetV1Binding>;
  // Local permission recheck after actual control/account waits. No network I/O.
  requireCurrent(
    binding: ResetV1Binding,
    tx: Prisma.TransactionClient,
  ): Promise<void>;
}
// Unmounted internal component. Caller/context/payload/delivery/operation admission
// remain separate; this class cannot infer permission from an email or UUID.
export class PasswordResetV1Service {
  readonly policy = 'PASSWORD_RESET_V1' as const;
  constructor(
    private readonly database: DatabaseService,
    private readonly authority?: ResetV1Authority,
  ) {}
  async issue(proof: unknown) {
    try {
      if (!this.authority) throw admissionUnavailable();
      const resolved = await this.authority.resolve(proof);
      if (
        !resolved ||
        typeof resolved.accountId !== 'string' ||
        typeof resolved.callerIssuer !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
          resolved.accountId,
        ) ||
        !resolved.callerIssuer ||
        resolved.callerIssuer.length > 255 ||
        /\s/.test(resolved.callerIssuer) ||
        [...resolved.callerIssuer].some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
        )
      )
        throw admissionUnavailable();
      const binding = Object.freeze({
        accountId: resolved.accountId,
        callerIssuer: resolved.callerIssuer,
        ...(resolved.authorization === undefined
          ? {}
          : { authorization: resolved.authorization }),
      });
      const token = createPasswordResetProof(),
        digest = digestPasswordResetProof(token)!,
        id = randomUUID();
      return await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id"=${binding.accountId}::uuid FOR UPDATE`;
        await this.authority!.requireCurrent(binding, tx);
        const rows = await tx.$queryRaw<{ id: string; expiresAt: Date }[]>`
     WITH stamp AS MATERIALIZED (SELECT clock_timestamp()::timestamptz(3) AS "now"),
     issued AS (
      INSERT INTO "PasswordResetProof" ("id","accountId","callerIssuer","emailNormalized","digestVersion","digest","issuedCredentialVersion","issuedMarketplaceGeneration","createdAt","expiresAt")
      SELECT ${id}::uuid,a."id",${binding.callerIssuer},a."emailNormalized",${digest.version},${digest.digest},a."credentialVersion",a."marketplaceAuthGeneration",stamp."now",stamp."now"+interval '30 minutes'
      FROM "Account" a CROSS JOIN stamp WHERE a."id"=${binding.accountId}::uuid AND a."status"='ACTIVE' AND a."emailVerifiedAt" IS NOT NULL
       AND a."credentialVersion"<2147483647 AND a."marketplaceAuthGeneration"<2147483647
      RETURNING "id","expiresAt"
     ), superseded AS (
      UPDATE "PasswordResetProof" p SET "supersededAt"=stamp."now" FROM stamp
      WHERE p."accountId"=${binding.accountId}::uuid AND p."id"<>${id}::uuid AND p."consumedAt" IS NULL AND p."supersededAt" IS NULL
       AND EXISTS(SELECT 1 FROM issued) RETURNING p."id"
     ) SELECT issued."id",issued."expiresAt",(SELECT count(*) FROM superseded) FROM issued
    `;
        if (rows.length !== 1) throw admissionUnavailable();
        return { proofId: rows[0].id, token, expiresAt: rows[0].expiresAt };
      });
    } catch {
      throw admissionUnavailable();
    }
  }
}
