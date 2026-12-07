import { ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';
import type {
  AdmissionFenceBinding,
  AdmissionFenceGrantEvidence,
} from '../sessions/auth-admission-fence.service';
import type { RecoveryConfig } from './recovery-config';

// An independently protected authority must supply a synchronous local fence.
// Reading an epoch from the same restored Auth DB/config is insufficient.
@Injectable()
export class RecoveryRestoreAuthority {
  assertCurrent(epoch: string): void {
    void epoch;
    throw admissionUnavailable();
  }
}
export async function boundedRecoveryTransaction<T>(
  database: DatabaseService,
  config: RecoveryConfig,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const b = config.budgets;
  return database.client.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('lock_timeout',${String(b.lockMs)},true),set_config('statement_timeout',${String(b.statementMs)},true)`;
      return run(tx);
    },
    { maxWait: b.maxWaitMs, timeout: b.transactionMs },
  );
}

@Injectable()
export class RecoveryGrantStore {
  constructor(private readonly database: DatabaseService) {}
  async read(id: string, config: RecoveryConfig) {
    return boundedRecoveryTransaction(this.database, config, (tx) =>
      tx.authRecoveryWorkerGrant.findUnique({ where: { id } }),
    );
  }
  async requireCurrent(
    binding: AdmissionFenceBinding,
    grant: AdmissionFenceGrantEvidence,
    config: RecoveryConfig,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    // Row locking needs UPDATE privilege. Runtime receives UPDATE(id) only;
    // the immutable-history trigger rejects ID edits. UPDATE(revokedAt) belongs
    // only to the separate administrative role. Runtime must not own this table.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "AuthRecoveryWorkerGrant" WHERE id=${grant.grantId}::uuid AND version=${grant.grantVersion}
      AND "workerIssuer"=${grant.workerIssuer} AND "workerSubject"=${grant.workerSubject}
      AND "serviceAudience"=${grant.serviceAudience} AND "grantIssuer"=${grant.grantIssuer}
      AND "callerIssuer"=${binding.callerIssuer} AND "contextBinding"=${binding.contextBinding}
      AND "namespaceId"=${binding.namespaceId}::uuid AND "admissionEpoch"=${binding.epoch}::uuid
      AND "attemptComponent"=${binding.attemptComponent}::uuid AND "restoreEpoch"=${config.restoreEpoch}::uuid
      AND "issuedAt"=${new Date(grant.issuedAtMs)}::timestamptz AND "expiresAt"=${new Date(grant.expiresAtMs)}::timestamptz
      AND "revokedAt" IS NULL AND "issuedAt"<=clock_timestamp() AND "expiresAt">clock_timestamp()
      AND "issuedAt">clock_timestamp()-${config.budgets.maxGrantAgeMs}::double precision*interval '1 millisecond'
      FOR UPDATE
    `;
    if (rows.length !== 1)
      throw new ForbiddenException({
        code: 'RECOVERY_ACCESS_DENIED',
        message: 'Recovery access is denied.',
      });
  }
  // Internal operator primitive, NOT a public revoke/provision endpoint. Caller
  // must supply independently reviewed local administrative authority.
  async revoke(
    id: string,
    version: number,
    config: RecoveryConfig,
    requireAuthority: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    await boundedRecoveryTransaction(this.database, config, async (tx) => {
      await lockAdmissionControl(tx);
      await requireAuthority(tx);
      const changed =
        await tx.$executeRaw`UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=clock_timestamp()
        WHERE id=${id}::uuid AND version=${version} AND "revokedAt" IS NULL`;
      if (changed !== 1) throw admissionUnavailable();
    });
  }
}
