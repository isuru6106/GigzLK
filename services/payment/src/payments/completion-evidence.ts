import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Payment } from '../generated/prisma/client';

export interface CompletionEvidence {
  assignmentId: string;
  contractRevision: number;
  submissionId: string;
  submissionRevision: number;
  approvalId: string;
  approvedAt: string;
  approvedBy: string;
  workerAccountId: string;
}

export function exactEvidence(
  value: unknown,
  assignmentId: string,
): CompletionEvidence {
  const e = value as CompletionEvidence | null;
  const fields = [
    'assignmentId',
    'contractRevision',
    'submissionId',
    'submissionRevision',
    'approvalId',
    'approvedAt',
    'approvedBy',
    'workerAccountId',
  ];
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if (
    !e ||
    Object.keys(e).sort().join() !== fields.sort().join() ||
    ![
      e.assignmentId,
      e.submissionId,
      e.approvalId,
      e.approvedBy,
      e.workerAccountId,
    ].every((v) => typeof v === 'string' && uuid.test(v)) ||
    e.assignmentId !== assignmentId ||
    !Number.isSafeInteger(e.contractRevision) ||
    e.contractRevision < 1 ||
    !Number.isSafeInteger(e.submissionRevision) ||
    e.submissionRevision < 1 ||
    typeof e.approvedAt !== 'string' ||
    !Number.isFinite(Date.parse(e.approvedAt)) ||
    new Date(e.approvedAt).toISOString() !== e.approvedAt ||
    Date.parse(e.approvedAt) > Date.now()
  ) {
    throw new Error('COMPLETION_BINDING_INVALID');
  }
  return Object.freeze({
    assignmentId: e.assignmentId,
    contractRevision: e.contractRevision,
    submissionId: e.submissionId,
    submissionRevision: e.submissionRevision,
    approvalId: e.approvalId,
    approvedAt: e.approvedAt,
    approvedBy: e.approvedBy,
    workerAccountId: e.workerAccountId,
  });
}

export function sameEvidence(
  a: CompletionEvidence,
  b: CompletionEvidence,
): boolean {
  return Object.keys(a).every(
    (k) =>
      a[k as keyof CompletionEvidence] === b[k as keyof CompletionEvidence],
  );
}

export type LockedApprovalCheck = (
  payment: Payment,
) => Promise<CompletionEvidence>;

// No approved live release authority or cross-service mutation fencing adapter yet.
@Injectable()
export class PaymentMutationAuthority {
  check(
    _payment: Payment,
    _callerId: string,
    _action: 'APPROVE' | 'RELEASE',
  ): Promise<CompletionEvidence> {
    void _payment;
    void _callerId;
    void _action;
    return Promise.reject(
      new ServiceUnavailableException({ code: 'COMPLETION_UNAVAILABLE' }),
    );
  }
}
