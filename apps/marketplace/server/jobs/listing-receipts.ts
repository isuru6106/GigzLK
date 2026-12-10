import 'server-only';
import { createHash } from 'node:crypto';
import type { QueryResult, QueryResultRow } from 'pg';
import type { ListingCancellation } from './cancel-listing.ts';

export type ListingReceipt = Readonly<{
  domain: 'MARKETPLACE_LISTING'; stage: 'BFF_INTENT_COMPLETE' | 'MARKETPLACE_CLOSE';
  ticketId: string; operationKey: string; scopeHash: string; evidenceId: string;
}>;
export type ListingTransactionQuery = <R extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]) => Promise<QueryResult<R>>;
// Hash EXACT historical custody, not a changing worker/lease or Auth admission.
export function listingScopeHash(c: ListingCancellation): string {
  return createHash('sha256').update(JSON.stringify(['MARKETPLACE_LISTING', c.operationId, c.publisherId, c.jobId,
    c.expectedRevision, c.sessionId, c.contextId, c.epoch, c.fence])).digest('hex');
}
export function listingReceipt(input: ListingReceipt, command: ListingCancellation, stage: ListingReceipt['stage']): ListingReceipt {
  if (!input || Object.keys(input).length !== 6 || input.domain !== 'MARKETPLACE_LISTING' || input.stage !== stage ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.ticketId) ||
    input.operationKey !== command.operationId || input.scopeHash !== listingScopeHash(command) ||
    !/^[A-Za-z0-9:_-]{1,255}$/.test(input.evidenceId)) throw Error('Original listing receipt mismatch');
  return Object.freeze({ domain: input.domain, stage, ticketId: input.ticketId, operationKey: input.operationKey, scopeHash: input.scopeHash, evidenceId: input.evidenceId });
}
// Must be passed the SAME leased transaction query that performs intent mutation,
// including its local ticket checks and bounded timeouts. Never a Pool.query.
export async function writeListingIntentReceipt(query: ListingTransactionQuery, input: ListingReceipt): Promise<void> {
  if (input.domain !== 'MARKETPLACE_LISTING' || input.stage !== 'BFF_INTENT_COMPLETE') throw Error('Wrong receipt domain');
  const values = [input.ticketId, input.operationKey, input.scopeHash, input.evidenceId];
  await query(`INSERT INTO bff_listing_cancel_receipt(ticket_id,operation_key,scope_hash,evidence_id)
    VALUES($1,$2,$3,$4) ON CONFLICT(ticket_id) DO NOTHING`, values);
  const row = (await query('SELECT ticket_id,operation_key,scope_hash,evidence_id FROM bff_listing_cancel_receipt WHERE ticket_id=$1', [input.ticketId])).rows[0];
  if (!row || [row.ticket_id, row.operation_key, row.scope_hash, row.evidence_id].some((v, i) => v !== values[i])) throw Error('Immutable listing receipt conflict');
}
// Member 2/Marketplace writer contract: write the receipt on the very same
// transaction/client as OPEN->CLOSED, after publisher/revision checks. The BFF
// cannot manufacture that receipt from an HTTP 200 or write the remote database.
export interface MarketplaceListingReceiptWriter {
  writeInCloseTransaction(query: ListingTransactionQuery, receipt: ListingReceipt, command: ListingCancellation): Promise<void>;
}
