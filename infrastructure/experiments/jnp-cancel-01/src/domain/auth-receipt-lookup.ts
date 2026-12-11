import type { Pool } from 'pg';
// @ts-expect-error Existing canonical immutable identity helper.
import { canonical } from '../identity.mjs';
import { copyScope, type Ticket } from './postgres-fence.ts';
import type { OutcomeLookup, LookupResult } from './reconciliation.ts';
// Read only the #302 Auth-domain receipt, never a listing/HTTP acknowledgement.
export class AuthCommitReceiptLookup implements OutcomeLookup {
  private readonly pool: Pool;
  private readonly current: () => void;
  constructor(
    pool: Pool,
    current: () => void = () => {
      throw Error('Independent Auth lookup authority unavailable');
    },
  ) {
    this.pool = pool;
    this.current = current;
  }
  private check() {
    const value: unknown = this.current();
    if (value !== undefined) {
      if (typeof (value as { then?: unknown })?.then === 'function')
        void Promise.resolve(value).catch(() => {});
      throw Error('Local receipt authority required');
    }
  }
  async lookup(ticket: Ticket, signal: AbortSignal): Promise<LookupResult> {
    signal.throwIfAborted();
    this.check();
    if (ticket.stage !== 'auth-cancel')
      throw Error('Auth cancellation stage required');
    const scope = copyScope(ticket.scope),
      b = scope.binding;
    const expected = {
      callerIssuer: b.callerIssuer,
      audience: 'MARKETPLACE',
      contextBinding: b.contextBinding,
      namespaceId: b.admission.namespaceId,
      epoch: b.admission.epoch,
      attemptComponent: b.admission.attemptComponent,
    };
    const r = (
      await this.pool.query(
        `SELECT operation_key,scope_hash,evidence_id,domain,stage,auth_reference
      FROM jnp_domain_receipt WHERE ticket_id=$1`,
        [ticket.ticketId],
      )
    ).rows[0];
    this.check();
    signal.throwIfAborted();
    if (!r) return { status: 'UNKNOWN' };
    if (
      r.operation_key !== ticket.operationKey ||
      r.scope_hash !== ticket.scopeHash ||
      r.evidence_id !== `auth:${ticket.ticketId}` ||
      r.domain !== 'AUTH_ADMISSION_CANCEL' ||
      r.stage !== 'AUTH_CANCEL' ||
      canonical(r.auth_reference) !== canonical(expected)
    )
      throw Error('Exact Auth receipt mismatch');
    return {
      status: 'SETTLED',
      evidence: { kind: 'COMMIT_CONFIRMED', evidenceId: r.evidence_id },
    };
  }
}
