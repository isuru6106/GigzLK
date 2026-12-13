import {
  CandidateContractRead,
  canonicalId,
  exactKeys,
  type ReadBinding,
} from './candidate-contract-read';

export type MembershipParties = Readonly<{
  workerAccountId: string;
  publisherAccountId: string;
}>;
export type MembershipProjection = Readonly<{
  assignmentId: string;
  contractRevision: number;
  fields: Readonly<{
    eligible: boolean;
    recipientAccountIds: readonly string[];
  }>;
}>;

// Candidate context ONLY. The host must supply independently verified assignment
// parties and current action/lifecycle/delegation policy. It grants no room join,
// message, producer event admission, inbox disclosure or delivery permission.
export class CandidateMembershipContextClient {
  constructor(private readonly reads: CandidateContractRead) {}
  async lookup(
    input: ReadBinding,
    parties: MembershipParties,
  ): Promise<MembershipProjection> {
    const expected = Object.freeze({ ...parties });
    if (
      !exactKeys(expected, ['workerAccountId', 'publisherAccountId']) ||
      !canonicalId(expected.workerAccountId) ||
      !canonicalId(expected.publisherAccountId) ||
      expected.workerAccountId === expected.publisherAccountId ||
      input.action !== 'READ_ASSIGNMENT_MEMBERSHIP' ||
      ![expected.workerAccountId, expected.publisherAccountId].includes(
        input.accountId,
      )
    )
      throw Error('Independent party binding required');
    return this.reads.read(input, (value, binding) => {
      if (
        !exactKeys(value, ['assignmentId', 'contractRevision', 'fields']) ||
        value.assignmentId !== binding.assignmentId ||
        value.contractRevision !== binding.contractRevision ||
        !exactKeys(value.fields, ['eligible', 'recipientAccountIds']) ||
        value.fields.eligible !== true ||
        !Array.isArray(value.fields.recipientAccountIds) ||
        value.fields.recipientAccountIds.length > 8 ||
        new Set(value.fields.recipientAccountIds).size !==
          value.fields.recipientAccountIds.length ||
        !value.fields.recipientAccountIds.every(
          (id: unknown) =>
            canonicalId(id) &&
            [expected.workerAccountId, expected.publisherAccountId].includes(
              id,
            ),
        ) ||
        !value.fields.recipientAccountIds.includes(binding.accountId)
      )
        throw Error('Membership context unavailable');
      return Object.freeze({
        assignmentId: binding.assignmentId,
        contractRevision: binding.contractRevision,
        fields: Object.freeze({
          eligible: true,
          recipientAccountIds: Object.freeze([
            ...(value.fields.recipientAccountIds as string[]),
          ]),
        }),
      });
    });
  }
}
