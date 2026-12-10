import type { Prisma } from '../generated/prisma/client';
import type { AdmissionFenceBinding } from '../sessions/auth-admission-fence.service';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import { canonicalUuid, text } from './recovery-wire';

export type RecoveryReceipt = Readonly<{
  ticketId: string;
  operationKey: string;
  scopeHash: string;
  evidenceId: string;
}>;
export function snapshotRecoveryReceipt(
  input: RecoveryReceipt,
): RecoveryReceipt {
  if (
    !input ||
    !canonicalUuid(input.ticketId) ||
    ![input.operationKey, input.scopeHash].every((v) =>
      /^[a-f0-9]{64}$/.test(v),
    ) ||
    !text(input.evidenceId)
  )
    throw admissionUnavailable();
  return Object.freeze({
    ticketId: input.ticketId,
    operationKey: input.operationKey,
    scopeHash: input.scopeHash,
    evidenceId: input.evidenceId,
  });
}

// SAME already-authorized cancellation transaction, never a separate pool.
// Presence proves this ticket's commit; absence cannot establish rollback.
export async function writeRecoveryReceipt(
  tx: Prisma.TransactionClient,
  input: RecoveryReceipt,
  binding: AdmissionFenceBinding,
): Promise<void> {
  const r = snapshotRecoveryReceipt(input);
  const reference = JSON.stringify(binding);
  await tx.$executeRaw`INSERT INTO jnp_domain_receipt
    (ticket_id,operation_key,scope_hash,evidence_id,domain,stage,auth_reference)
    SELECT ${r.ticketId}::uuid,${r.operationKey},${r.scopeHash},${r.evidenceId},
      'AUTH_ADMISSION_CANCEL','AUTH_CANCEL',${reference}::jsonb
    FROM "AuthAdmissionCancellationFence" WHERE "namespaceId"=${binding.namespaceId}::uuid
      AND epoch=${binding.epoch}::uuid AND "attemptComponent"=${binding.attemptComponent}::uuid
      AND "callerIssuer"=${binding.callerIssuer} AND audience='MARKETPLACE'
      AND "contextBinding"=${binding.contextBinding}
    ON CONFLICT (ticket_id) DO NOTHING`;
  const rows = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT true AS ok FROM jnp_domain_receipt
    WHERE ticket_id=${r.ticketId}::uuid AND operation_key=${r.operationKey}
      AND scope_hash=${r.scopeHash} AND evidence_id=${r.evidenceId}
      AND domain='AUTH_ADMISSION_CANCEL' AND stage='AUTH_CANCEL' AND auth_reference=${reference}::jsonb`;
  if (rows.length !== 1) throw admissionUnavailable();
}
