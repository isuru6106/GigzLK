import 'server-only';
import type { Pool, PoolClient } from 'pg';
import type { PhaseBudget } from '../auth/jnp-deadline.ts';
import type { ListingCancellation, ListingCancellationStore } from './cancel-listing.ts';

export function createListingCancellationStore(pool: Pool): ListingCancellationStore {
  async function transaction<T>(command: ListingCancellation, budget: PhaseBudget, write: boolean): Promise<T> {
    budget.assertCurrent();
    let client: PoolClient | undefined, submitted = false, settled = false;
    try {
      client = await pool.connect(); budget.assertCurrent();
      await client.query('BEGIN');
      const left = Math.floor(Math.min(1500, budget.remainingMs())); if (left < 1) throw Error('Listing deadline');
      await client.query("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)", [String(left), String(Math.min(250, left))]);
      await client.query('SELECT max_records FROM bff_listing_cancel_control WHERE id=1 FOR UPDATE'); budget.assertCurrent();
      const row = (await client.query<{ command: ListingCancellation; complete: boolean }>('SELECT command,complete FROM bff_listing_cancel_intent WHERE operation_id=$1 FOR UPDATE', [command.operationId])).rows[0];
      // JSONB changes property order. Compare the canonical allowlisted scalars.
      if (row && (Object.keys(row.command).length !== Object.keys(command).length ||
        Object.entries(command).some(([key, value]) => row.command[key as keyof ListingCancellation] !== value))) throw Error('Original listing command mismatch');
      let result: boolean | string;
      if (write) {
        if (!row) throw Error('Original listing intent missing');
        await client.query('UPDATE bff_listing_cancel_intent SET complete=true WHERE operation_id=$1', [command.operationId]); result = true;
      } else if (row) result = row.complete ? 'COMPLETE' : 'PENDING';
      else {
        await client.query('INSERT INTO bff_listing_cancel_intent(operation_id,command) VALUES($1,$2::jsonb)', [command.operationId, JSON.stringify(command)]); result = 'RESERVED';
      }
      budget.assertCurrent(); submitted = true;
      const committed = await client.query('COMMIT'); if (committed.command !== 'COMMIT') throw Error('Listing custody unconfirmed');
      settled = true; budget.assertCurrent(); return result as T;
    } catch {
      if (client && !submitted) { try { settled = (await client.query('ROLLBACK')).command === 'ROLLBACK'; } catch { /* Retain uncertainty. */ } }
      throw Error('Listing custody unconfirmed');
    } finally { client?.release(!settled); }
  }
  return Object.freeze({ prepare: (command, budget) => transaction<'RESERVED' | 'PENDING' | 'COMPLETE'>(command, budget, false),
    complete: (command, budget) => transaction<boolean>(command, budget, true) });
}
