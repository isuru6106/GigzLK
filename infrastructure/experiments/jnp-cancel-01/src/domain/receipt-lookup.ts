import type { Pool } from 'pg';
import type { Ticket } from './postgres-fence.ts';
import type { OutcomeLookup, LookupResult } from './reconciliation.ts';

// Read-only implementation of an INTERNAL receipt contract proposal. The live
// Auth/BFF writers do not write this table; that owner agreement remains required.
// Absence is ALWAYS unknown, never proof of rollback/non-execution.
export class PgCommitReceiptLookup implements OutcomeLookup {
  private readonly pool: Pool;
  constructor(pool: Pool) { this.pool = pool; }
  async lookup(ticket: Ticket, signal: AbortSignal): Promise<LookupResult> {
    signal.throwIfAborted();
    const rows = (await this.pool.query(`SELECT ticket_id,operation_key,scope_hash,evidence_id FROM jnp_domain_receipt
      WHERE ticket_id=$1`, [ticket.ticketId])).rows;
    signal.throwIfAborted();
    if (!rows.length) return Object.freeze({ status: 'UNKNOWN' });
    const row = rows[0];
    if (row.ticket_id !== ticket.ticketId || row.operation_key !== ticket.operationKey || row.scope_hash !== ticket.scopeHash ||
        typeof row.evidence_id !== 'string' || row.evidence_id.length < 1 || row.evidence_id.length > 255) throw Error('Original receipt binding mismatch');
    return Object.freeze({ status: 'SETTLED', evidence: Object.freeze({ kind: 'COMMIT_CONFIRMED', evidenceId: row.evidence_id }) });
  }
}
