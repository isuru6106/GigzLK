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
import { RecoveryDeadline } from './recovery-deadline';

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
  deadline?: RecoveryDeadline,
): Promise<T> {
  const b = config.budgets;
  const budget =
    deadline ?? new RecoveryDeadline(b.maxWaitMs + b.transactionMs);
  const limits = budget.transactionLimits(b);
  const value = await database.client.$transaction(async (tx) => {
    // Acquisition already consumed elapsed time. Recompute SQL limits after
    // the pool wait; never set zero (PostgreSQL would disable the timeout).
    const remaining = Math.min(limits.timeout, budget.remainingMs());
    const statementMs = Math.min(b.statementMs, remaining - 1);
    const lockMs = Math.min(b.lockMs, statementMs - 1);
    if (lockMs < 1) throw admissionUnavailable();
    await tx.$queryRaw`SELECT set_config('lock_timeout',${String(lockMs)},true),set_config('statement_timeout',${String(statementMs)},true)`;
    budget.assertCurrent();
    const value = await run(tx);
    budget.assertCurrent(); // Callback boundary, not physical COMMIT fencing.
    return value;
  }, limits);
  // Settlement can arrive after the callback's final check. A late commit is
  // unconfirmed to this caller; this check does not claim that it rolled back.
  budget.assertCurrent();
  return value;
}

@Injectable()
export class RecoveryGrantStore {
  constructor(private readonly database: DatabaseService) {}
  async read(id: string, config: RecoveryConfig, deadline?: RecoveryDeadline) {
    return boundedRecoveryTransaction(
      this.database,
      config,
      (tx) => tx.authRecoveryWorkerGrant.findUnique({ where: { id } }),
      deadline,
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
    deadline?: RecoveryDeadline,
  ): Promise<void> {
    await boundedRecoveryTransaction(
      this.database,
      config,
      async (tx) => {
        await lockAdmissionControl(tx);
        await requireAuthority(tx);
        const changed =
          await tx.$executeRaw`UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=clock_timestamp()
        WHERE id=${id}::uuid AND version=${version} AND "revokedAt" IS NULL`;
        if (changed !== 1) throw admissionUnavailable();
      },
      deadline,
    );
  }
}
