import { listingReceipt, type MarketplaceListingReceiptWriter, type ListingTransactionQuery, type ListingReceipt } from '../../../../../apps/marketplace/server/jobs/listing-receipts.ts';
import type { ListingCancellation } from '../../../../../apps/marketplace/server/jobs/cancel-listing.ts';
export class PostgresMarketplaceListingReceiptWriter implements MarketplaceListingReceiptWriter {
  async writeInCloseTransaction(query: ListingTransactionQuery, input: ListingReceipt, command: ListingCancellation): Promise<void> {
    const r = listingReceipt(input, command, 'MARKETPLACE_CLOSE');
    const values = [r.ticketId, r.operationKey, r.scopeHash, r.evidenceId];
    await query('INSERT INTO marketplace_listing_close_receipt(ticket_id,operation_key,scope_hash,evidence_id) VALUES($1,$2,$3,$4) ON CONFLICT(ticket_id) DO NOTHING', values);
    const row = (await query('SELECT ticket_id,operation_key,scope_hash,evidence_id FROM marketplace_listing_close_receipt WHERE ticket_id=$1', [r.ticketId])).rows[0];
    if (!row || [row.ticket_id, row.operation_key, row.scope_hash, row.evidence_id].some((v, i) => v !== values[i])) throw Error('Immutable Marketplace receipt conflict');
  }
}
