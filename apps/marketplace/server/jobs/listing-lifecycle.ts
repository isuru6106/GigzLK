import 'server-only';
import { randomUUID } from 'node:crypto';
import type { PhaseBudget } from '../auth/jnp-deadline.ts';
import { listingCancellation, type ListingCancellation, type ListingTicket } from './cancel-listing.ts';
import { listingReceipt, listingScopeHash, type ListingReceipt } from './listing-receipts.ts';

export type ListingTicketScope = Readonly<{
  domain: 'MARKETPLACE_LISTING'; action: 'CLOSE_LISTING'; method: 'POST'; resource: string;
  original: ListingCancellation;
}>;
export type ListingJournalReference = Readonly<{ ticketId: string; operationKey: string; scopeHash: string }>;
export interface ListingTicketAuthority {
  // Independently maintained LOCAL authority snapshots only. No SQL/network in
  // these callbacks; remainingMs includes the independently agreed margin.
  assertCurrent(scope: ListingTicketScope, ref: ListingJournalReference): void;
  remainingMs(scope: ListingTicketScope, ref: ListingJournalReference): number;
}
export interface ListingJournal {
  // Listing-specific namespace/codec required. #297 PostgresFenceStore currently
  // accepts AdmissionBinding and must NOT be cast to this interface.
  enter(ref: ListingJournalReference, scope: ListingTicketScope, budget: PhaseBudget): Promise<void>;
  recordListingClosed(ref: ListingJournalReference, scope: ListingTicketScope): Promise<void>;
  settle(ref: ListingJournalReference, kind: 'WRITE_CONFIRMED' | 'NO_WRITE_CONFIRMED'): Promise<void>;
  uncertain(ref: ListingJournalReference): Promise<void>;
}
const sync = (run: () => void) => {
  const value: unknown = run();
  if (value !== undefined) {
    if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {});
    throw Error('Local synchronous listing authority required');
  }
};
export function createAwaitableListingLifecycle(journal: ListingJournal, authority: ListingTicketAuthority) {
  // Snapshot methods before asynchronous persistence. No accepting default.
  const enter = journal.enter.bind(journal), closed = journal.recordListingClosed.bind(journal), settle = journal.settle.bind(journal), uncertain = journal.uncertain.bind(journal);
  const current = authority.assertCurrent.bind(authority), remaining = authority.remainingMs.bind(authority);
  return async (input: ListingCancellation, budget: PhaseBudget): Promise<ListingTicket> => {
    const original = listingCancellation({ accountId: input.publisherId, sessionId: input.sessionId, accessToken: '', contextId: input.contextId, epoch: input.epoch, fence: input.fence }, input.jobId, input.expectedRevision);
    if (original.operationId !== input.operationId) throw Error('Original listing identity mismatch');
    const scope: ListingTicketScope = Object.freeze({ domain: 'MARKETPLACE_LISTING', action: 'CLOSE_LISTING', method: 'POST', resource: `/internal/v1/marketplace/jobs/${original.jobId}/close`, original });
    const ref = Object.freeze({ ticketId: randomUUID(), operationKey: original.operationId, scopeHash: listingScopeHash(original) });
    const assertCurrent = () => { budget.assertCurrent(); sync(() => current(scope, ref)); };
    const remainingMs = () => {
      assertCurrent(); const n = remaining(scope, ref);
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 1) throw Error('Listing permit unavailable');
      return Math.min(n, budget.remainingMs());
    };
    assertCurrent();
    try { await enter(ref, scope, budget); assertCurrent(); }
    catch (error) { await uncertain(ref); throw error; } // Same preallocated identity even if entry ACK was lost.
    const intentReceipt: ListingReceipt = listingReceipt({ domain: 'MARKETPLACE_LISTING', stage: 'BFF_INTENT_COMPLETE', ...ref, evidenceId: `intent:${ref.ticketId}` }, original, 'BFF_INTENT_COMPLETE');
    return Object.freeze({ assertCurrent, remainingMs, intentReceipt,
      listingClosed: async () => { await closed(ref, scope); },
      confirmed: async kind => { await settle(ref, kind); },
      uncertain: async () => { await uncertain(ref); },
    });
  };
}
