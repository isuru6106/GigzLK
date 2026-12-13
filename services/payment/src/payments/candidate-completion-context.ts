import {
  CandidateContractRead,
  canonicalId,
  canonicalRevision,
  exactKeys,
  type ReadBinding,
} from '../candidate-contract-read';

export type CandidateCompletion = Readonly<{
  assignmentId: string;
  contractRevision: number;
  status: string;
  submissionId?: string;
  submissionRevision?: number;
  approvalId?: string;
}>;
// Strict #323 projection inspection, deliberately NOT a PaymentCompletionClient.
// The wire lacks approvedAt, approvedBy and workerAccountId. Supplying those from
// caller input or treating APPROVED as financial authority would weaken PAY-06.F2.
export class CandidateCompletionContextClient {
  constructor(private readonly reads: CandidateContractRead) {}
  async lookup(
    binding: ReadBinding,
    expected: Readonly<{
      submissionId: string;
      submissionRevision: number;
      approvalId: string;
    }>,
  ): Promise<CandidateCompletion> {
    const references = Object.freeze({ ...expected });
    if (
      binding.action !== 'READ_COMPLETION_EVIDENCE' ||
      !exactKeys(references, [
        'submissionId',
        'submissionRevision',
        'approvalId',
      ]) ||
      !canonicalId(references.submissionId) ||
      !canonicalId(references.approvalId) ||
      !canonicalRevision(references.submissionRevision)
    )
      throw Error('Exact completion references required');
    return this.reads.read(binding, (value, request) => {
      if (
        !exactKeys(value, [
          'assignmentId',
          'contractRevision',
          'status',
          ...(typeof value === 'object' &&
          value !== null &&
          'status' in value &&
          value.status === 'APPROVED'
            ? ['submissionId', 'submissionRevision', 'approvalId']
            : []),
        ]) ||
        value.assignmentId !== request.assignmentId ||
        value.contractRevision !== request.contractRevision
      )
        throw Error('Completion context mismatch');
      if (value.status === 'APPROVED') {
        if (
          value.submissionId !== references.submissionId ||
          value.submissionRevision !== references.submissionRevision ||
          value.approvalId !== references.approvalId
        )
          throw Error('Exact evidence mismatch');
        return Object.freeze({
          assignmentId: request.assignmentId,
          contractRevision: request.contractRevision,
          status: 'APPROVED',
          ...references,
        });
      }
      if (
        !['PENDING', 'MISSING', 'REJECTED', 'REVOKED'].includes(
          String(value.status),
        )
      )
        throw Error('Invalid completion state');
      return Object.freeze({
        assignmentId: request.assignmentId,
        contractRevision: request.contractRevision,
        status: String(value.status),
      });
    });
  }
}
