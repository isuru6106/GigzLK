// Only this existing receiver operation has a reviewed transport on this baseline.
export const PENDING_CONTRACT_ACTIONS = Object.freeze([
  'ACCEPTED_OFFER_HANDOFF',
  'REPLACEMENT_CONTRACT_HANDOFF',
  'READ_COMPLETION_EVIDENCE',
  'READ_ASSIGNMENT_MEMBERSHIP',
] as const);
export function resolveContractRead(
  method: unknown,
  path: unknown,
): Readonly<{ action: 'READ_ASSIGNMENT'; assignmentId: string }> | undefined {
  if (method !== 'GET' || typeof path !== 'string') return undefined;
  const match =
    /^\/internal\/v1\/contracts\/assignments\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.exec(
      path,
    );
  return match
    ? Object.freeze({ action: 'READ_ASSIGNMENT', assignmentId: match[1] })
    : undefined;
}
