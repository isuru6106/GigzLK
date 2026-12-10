import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { listingCancellation } from '../../../../../apps/marketplace/server/jobs/cancel-listing.ts';
import { listingScopeHash, listingReceipt, type ListingReceipt } from '../../../../../apps/marketplace/server/jobs/listing-receipts.ts';
import type { ListingJournal, ListingJournalReference, ListingTicketScope } from '../../../../../apps/marketplace/server/jobs/listing-lifecycle.ts';
import type { PhaseBudget } from '../../../../../apps/marketplace/server/auth/jnp-deadline.ts';
import { PostgresFenceStore, type JournalCodec, type Evidence } from './postgres-fence.ts';

export const listingCodec: JournalCodec<ListingTicketScope> = Object.freeze({
  copy(input: ListingTicketScope) {
    if (!input || Object.keys(input).length !== 5 || input.domain !== 'MARKETPLACE_LISTING' || input.action !== 'CLOSE_LISTING' || input.method !== 'POST') throw Error('Listing namespace required');
    const c = input.original;
    if (!c || Object.keys(c).length !== 8) throw Error('Exact listing association required');
    const original = listingCancellation({ accountId: c.publisherId, sessionId: c.sessionId, accessToken: '', contextId: c.contextId, epoch: c.epoch, fence: c.fence }, c.jobId, c.expectedRevision);
    if (original.operationId !== c.operationId || input.resource !== `/internal/v1/marketplace/jobs/${original.jobId}/close`) throw Error('Listing resource mismatch');
    return Object.freeze({ domain: 'MARKETPLACE_LISTING', action: 'CLOSE_LISTING', method: 'POST', resource: input.resource, original });
  },
  operationKey: (input: ListingTicketScope) => input.original.operationId,
  scopeHash: (input: ListingTicketScope) => listingScopeHash(input.original),
  ownerFence: (input: ListingTicketScope) => input.original.fence,
});

// Reads exact transaction receipts OUTSIDE application locks. Returning an ACK,
// missing row or matching strings alone must not authorize settlement.
export interface ListingSettlementAuthority {
  verify(ref: ListingJournalReference, scope: ListingTicketScope, kind: 'WRITE_CONFIRMED' | 'NO_WRITE_CONFIRMED'): Promise<Evidence>;
}
const denySettlement: ListingSettlementAuthority = { verify: async () => { throw Error('Independent listing settlement unavailable'); } };

export class PostgresListingJournal implements ListingJournal {
  readonly domainAttachmentReady = false;
  private readonly store: PostgresFenceStore<ListingTicketScope>;
  private readonly pool: Pool;
  private readonly authority: ListingSettlementAuthority;
  constructor(store: PostgresFenceStore<ListingTicketScope>, pool: Pool, authority: ListingSettlementAuthority = denySettlement) {
    this.store = store; this.pool = pool; this.authority = Object.freeze({ verify: authority.verify.bind(authority) });
  }
  private async exact(ref: ListingJournalReference) {
    const t = await this.store.read(ref.ticketId);
    if (!t || t.operationKey !== ref.operationKey || t.scopeHash !== ref.scopeHash || t.stage !== 'listing-root') throw Error('Original listing ticket required');
    listingCodec.copy(t.scope); return t;
  }
  async enter(ref: ListingJournalReference, scope: ListingTicketScope, budget: PhaseBudget): Promise<void> {
    scope = listingCodec.copy(scope); budget.assertCurrent();
    if (ref.operationKey !== scope.original.operationId || ref.scopeHash !== listingScopeHash(scope.original)) throw Error('Listing reference mismatch');
    const t = await this.store.enter({ ticketId: ref.ticketId, invocationId: ref.ticketId, stage: 'listing-root', original: scope });
    // Child receipt identity is allocated once, retained on identical retries,
    // and never substitutes for the root unresolved-operation guard.
    await this.pool.query(`INSERT INTO jnp_fence.listing_progress(ticket_id,market_ticket_id) VALUES($1,$2) ON CONFLICT(ticket_id) DO NOTHING`, [t.ticketId, randomUUID()]);
    budget.assertCurrent();
  }
  async marketReceipt(ref: ListingJournalReference): Promise<ListingReceipt> {
    const t = await this.exact(ref);
    const row = (await this.pool.query('SELECT market_ticket_id FROM jnp_fence.listing_progress WHERE ticket_id=$1', [t.ticketId])).rows[0];
    if (!row) throw Error('Listing stage unavailable');
    return listingReceipt({ domain: 'MARKETPLACE_LISTING', stage: 'MARKETPLACE_CLOSE', ticketId: row.market_ticket_id,
      operationKey: t.operationKey, scopeHash: t.scopeHash, evidenceId: `market:${row.market_ticket_id}` }, t.scope.original, 'MARKETPLACE_CLOSE');
  }
  async recordListingClosed(ref: ListingJournalReference, scope: ListingTicketScope): Promise<void> {
    const t = await this.exact(ref);
    if (listingCodec.scopeHash(listingCodec.copy(scope)) !== t.scopeHash) throw Error('Listing association changed');
    const r = await this.pool.query('UPDATE jnp_fence.listing_progress SET close_ack=true WHERE ticket_id=$1 RETURNING ticket_id', [t.ticketId]);
    if (r.rowCount !== 1) throw Error('Original listing progress missing');
  }
  async settle(ref: ListingJournalReference, kind: 'WRITE_CONFIRMED' | 'NO_WRITE_CONFIRMED'): Promise<void> {
    const t = await this.exact(ref);
    const evidence = await this.authority.verify(ref, t.scope, kind);
    if (kind === 'WRITE_CONFIRMED' && evidence.kind !== 'COMMIT_CONFIRMED') throw Error('Cannot roll back confirmed listing closure');
    await this.store.confirm(t, evidence, 'listing:receipt-verifier');
  }
  async uncertain(ref: ListingJournalReference): Promise<void> {
    const t = await this.store.read(ref.ticketId);
    if (t) { if (t.operationKey !== ref.operationKey || t.scopeHash !== ref.scopeHash) throw Error('Listing reference mismatch'); await this.store.uncertain(t); }
  }
}
