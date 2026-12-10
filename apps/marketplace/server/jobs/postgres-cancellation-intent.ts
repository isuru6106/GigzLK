import 'server-only';
import type { Pool, PoolClient, QueryConfig, QueryResultRow } from 'pg';
import type { PhaseBudget } from '../auth/jnp-deadline.ts';
import type { ListingCancellation, ListingCancellationStore, ListingTicket } from './cancel-listing.ts';
import { listingReceipt, writeListingIntentReceipt } from './listing-receipts.ts';

export function createListingCancellationStore(pool: Pool): ListingCancellationStore {
  async function transaction<T>(command: ListingCancellation, budget: PhaseBudget, ticket: ListingTicket, write: boolean): Promise<T> {
    const assertTicket = ticket.assertCurrent.bind(ticket), ownerRemaining = ticket.remainingMs.bind(ticket);
    const receipt = ticket.intentReceipt && listingReceipt(ticket.intentReceipt, command, 'BFF_INTENT_COMPLETE');
    const ownerCheck = () => {
      const result: unknown = assertTicket();
      if (result !== undefined) {
        if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {});
        throw Error('Synchronous listing authority required');
      }
    };
    const remaining = () => {
      ownerCheck(); budget.assertCurrent();
      const value: unknown = ownerRemaining();
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {});
        throw Error('Listing permit unavailable');
      }
      return Math.floor(Math.min(1500, budget.remainingMs(), value));
    };
    const initial = remaining(); if (initial < 1) throw Error('Listing permit unavailable');
    const end = performance.now() + initial; // Acquisition and SQL share ONE initial horizon.
    const check = () => { const left = Math.floor(Math.min(remaining(), end - performance.now())); if (left < 1) throw Error('Listing deadline'); return left; };
    let client: PoolClient | undefined, submitted = false, settled = false;
    try {
      // pg has a pool-wide timeout, not a per-acquisition override. Bound THIS
      // acquisition and destroy any late arrival before it can submit BEGIN.
      let expired = false, timer: ReturnType<typeof setTimeout> | undefined;
      let rejectAcquisition: ((error: Error) => void) | undefined;
      const abort = () => { expired = true; rejectAcquisition?.(Error('Listing acquisition expired')); };
      const timeout = new Promise<never>((_resolve, reject) => { rejectAcquisition = reject; timer = setTimeout(abort, check()); });
      budget.signal.addEventListener('abort', abort, { once: true });
      try {
        check();
        const acquiring = pool.connect();
        void acquiring.then(late => { if (expired) { try { late.release(true); } catch { /* Cleanup failure is not settlement proof. */ } } }, () => {});
        client = await Promise.race([acquiring, timeout]);
      } finally { if (timer !== undefined) clearTimeout(timer); budget.signal.removeEventListener('abort', abort); }
      check();
      const raw = <R extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = [], left = check()) => {
        const config: QueryConfig<unknown[]> & { query_timeout: number } = { text, values, query_timeout: left };
        return client!.query<R>(config);
      };
      const configure = async () => {
        const left = check();
        await raw("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)",
          [String(Math.min(750, left)), String(Math.min(250, left))], left);
        check();
      };
      const query = async <R extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []) => {
        await configure();
        const left = check(); // AFTER timeout-configuration await, immediately before any mutation.
        const result = await raw<R>(text, values, left);
        check(); // Fresh authority/permit after every row-lock wait.
        return result;
      };
      await raw('BEGIN');
      await query('SELECT max_records FROM bff_listing_cancel_control WHERE id=1 FOR UPDATE');
      const row = (await query<{ command: ListingCancellation; complete: boolean }>('SELECT command,complete FROM bff_listing_cancel_intent WHERE operation_id=$1 FOR UPDATE', [command.operationId])).rows[0];
      // JSONB changes property order. Compare the canonical allowlisted scalars.
      if (row && (Object.keys(row.command).length !== Object.keys(command).length ||
        Object.entries(command).some(([key, value]) => row.command[key as keyof ListingCancellation] !== value))) throw Error('Original listing command mismatch');
      let result: boolean | string;
      if (write) {
        if (!row) throw Error('Original listing intent missing');
        await query('UPDATE bff_listing_cancel_intent SET complete=true WHERE operation_id=$1', [command.operationId]); result = true;
        if (receipt) await writeListingIntentReceipt(query, receipt);
      } else if (row) result = row.complete ? 'COMPLETE' : 'PENDING';
      else {
        await query('INSERT INTO bff_listing_cancel_intent(operation_id,command) VALUES($1,$2::jsonb)', [command.operationId, JSON.stringify(command)]); result = 'RESERVED';
      }
      await configure();
      const left = check(); submitted = true; // Last synchronous authority check before native COMMIT submission.
      const committed = await raw('COMMIT', [], left); if (committed.command !== 'COMMIT') throw Error('Listing custody unconfirmed');
      settled = true; check(); return result as T;
    } catch {
      if (client && !submitted) { try { settled = (await client.query('ROLLBACK')).command === 'ROLLBACK'; } catch { /* Retain uncertainty. */ } }
      throw Error('Listing custody unconfirmed');
    } finally { client?.release(!settled); }
  }
  return Object.freeze({ prepare: (command, budget, ticket) => transaction<'RESERVED' | 'PENDING' | 'COMPLETE'>(command, budget, ticket, false),
    complete: (command, budget, ticket) => transaction<boolean>(command, budget, ticket, true) });
}
