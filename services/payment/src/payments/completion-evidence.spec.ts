import { exactEvidence, sameEvidence } from './completion-evidence';

const id = '00000000-0000-4000-8000-000000000001';
const evidence = {
  assignmentId: id,
  contractRevision: 1,
  submissionId: id,
  submissionRevision: 1,
  approvalId: id,
  approvedAt: '2026-01-01T00:00:00.000Z',
  approvedBy: id,
  workerAccountId: id,
};
describe('Exact completion evidence', () => {
  it.each([
    null,
    true,
    { assignmentId: id },
    { ...evidence, contractRevision: 0 },
    { ...evidence, submissionRevision: 1.5 },
    { ...evidence, approvalId: 'unverified' },
    { ...evidence, approvedAt: '2099-01-01T00:00:00.000Z' },
    { ...evidence, sessionId: id },
    { ...evidence, workerAccountId: undefined },
  ])('rejects incomplete, loose or invalid authority evidence %j', (value) => {
    expect(() => exactEvidence(value, id)).toThrow();
  });
  it('takes an immutable copy rather than retaining a changing upstream reference', () => {
    const input = { ...evidence },
      snapshot = exactEvidence(input, id);
    input.submissionRevision = 2;
    expect(snapshot.submissionRevision).toBe(1);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(sameEvidence(snapshot, input)).toBe(false);
  });
  it('rejects evidence for another assignment even with the same submission', () => {
    expect(() =>
      exactEvidence(evidence, '00000000-0000-4000-8000-000000000002'),
    ).toThrow();
  });
});
