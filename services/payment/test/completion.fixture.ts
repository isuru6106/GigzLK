// Synthetic evidence for legacy regression fixtures ONLY. Never imported by runtime.
import type { Payment } from '../src/generated/prisma/client';
import { DatabaseService } from '../src/database.service';
import {
  PaymentMutationAuthority,
  type CompletionEvidence,
} from '../src/payments/completion-evidence';
import { PaymentReleaseService } from '../src/payments/payment-release.service';
import { PaymentApprovalRepository } from '../src/payments/payment-approval.repository';

export function evidenceFor(
  assignmentId: string,
  actor = '00000000-0000-4000-8000-000000000003',
): CompletionEvidence {
  return {
    assignmentId,
    contractRevision: 1,
    submissionId: assignmentId,
    submissionRevision: 1,
    approvalId: assignmentId,
    approvedAt: '2026-01-01T00:00:00.000Z',
    approvedBy: actor,
    workerAccountId: assignmentId,
  };
}
export class FixtureAuthority extends PaymentMutationAuthority {
  constructor(private readonly db?: DatabaseService) {
    super();
  }
  override async check(p: Payment, actor: string): Promise<CompletionEvidence> {
    const saved = await this.db?.paymentCompletionBinding.findUnique({
      where: { paymentId: p.id },
    });
    return saved
      ? (saved.evidence as unknown as CompletionEvidence)
      : evidenceFor(
          p.assignmentId,
          /^[0-9a-f-]{36}$/i.test(actor) ? actor : undefined,
        );
  }
}
export class FixtureApprovalRepository extends PaymentApprovalRepository {
  constructor(db: DatabaseService) {
    super(db, new FixtureAuthority(db));
  }
}
export class FixtureReleaseService extends PaymentReleaseService {
  constructor(private readonly fixtureDb: DatabaseService) {
    super(fixtureDb, new FixtureAuthority());
  }
  override async release(id: string, actor: string, key: string) {
    const p = await this.fixtureDb.payment.findUnique({ where: { id } });
    if (
      p?.approvedAt &&
      !(await this.fixtureDb.paymentCompletionBinding.findUnique({
        where: { paymentId: id },
      }))
    ) {
      const evidence = evidenceFor(
        p.assignmentId,
        /^[0-9a-f-]{36}$/i.test(actor) ? actor : undefined,
      );
      await this.fixtureDb.paymentCompletionBinding.createMany({
        skipDuplicates: true,
        data: {
          paymentId: id,
          evidence: { ...evidence },
          workerAccountId: evidence.workerAccountId,
        },
      });
    }
    return super.release(id, actor, key);
  }
}
