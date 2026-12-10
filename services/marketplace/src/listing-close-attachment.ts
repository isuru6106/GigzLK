import type { QueryResult, QueryResultRow } from 'pg';
// Explicit in-process experiment dependency only; HTTP/controller never supplies it.
export interface ListingCloseAttachment {
  assertCurrent(): void;
  remainingMs(): number;
  writeReceipt(query: <R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) => Promise<QueryResult<R>>): Promise<void>;
}
