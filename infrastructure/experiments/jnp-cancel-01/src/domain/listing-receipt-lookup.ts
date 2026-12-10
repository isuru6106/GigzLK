import type { Pool } from 'pg';
import type { ListingJournalReference, ListingTicketScope } from '../../../../../apps/marketplace/server/jobs/listing-lifecycle.ts';
import type { Evidence } from './postgres-fence.ts';
import type { ListingSettlementAuthority, PostgresListingJournal } from './listing-journal.ts';
import { listingCodec } from './listing-journal.ts';
// Exact positive receipts from BOTH business transactions; absence is never rollback.
export class ListingReceiptVerifier implements ListingSettlementAuthority {
  private readonly bff: Pool;
  private readonly marketplace: Pool;
  private readonly marketReceipt: PostgresListingJournal['marketReceipt'];
  private readonly current: () => void;
  constructor(bff: Pool, marketplace: Pool, marketReceipt: PostgresListingJournal['marketReceipt'], current: () => void = () => { throw Error('Independent settlement authority unavailable'); }) {
    this.bff = bff; this.marketplace = marketplace; this.marketReceipt = marketReceipt; this.current = current;
  }
  private assertCurrent() {
    const result: unknown = this.current();
    if (result !== undefined) { if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {}); throw Error('Local settlement snapshot required'); }
  }
  async verify(ref: ListingJournalReference, scope: ListingTicketScope, kind: 'WRITE_CONFIRMED' | 'NO_WRITE_CONFIRMED'): Promise<Evidence> {
    this.assertCurrent();
    const original = listingCodec.copy(scope);
    if (listingCodec.operationKey(original) !== ref.operationKey || listingCodec.scopeHash(original) !== ref.scopeHash) throw Error('Original listing settlement scope mismatch');
    if (kind !== 'WRITE_CONFIRMED') throw Error('Positive no-write evidence interface remains required');
    const remote = await this.marketReceipt(ref);
    const a = (await this.bff.query('SELECT ticket_id,operation_key,scope_hash,evidence_id FROM bff_listing_cancel_receipt WHERE ticket_id=$1', [ref.ticketId])).rows[0];
    const b = (await this.marketplace.query('SELECT ticket_id,operation_key,scope_hash,evidence_id FROM marketplace_listing_close_receipt WHERE ticket_id=$1', [remote.ticketId])).rows[0];
    this.assertCurrent();
    if (!a || !b || a.ticket_id !== ref.ticketId || a.operation_key !== ref.operationKey || a.scope_hash !== ref.scopeHash || a.evidence_id !== `intent:${ref.ticketId}` ||
      b.ticket_id !== remote.ticketId || b.operation_key !== remote.operationKey || b.scope_hash !== remote.scopeHash || b.evidence_id !== remote.evidenceId) throw Error('Listing settlement UNKNOWN');
    return Object.freeze({ kind: 'COMMIT_CONFIRMED', evidenceId: `listing:${ref.ticketId}` });
  }
}
