import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { ExperimentFence, type Permit, type Entry } from './fence.ts';

// This port accepts dependency PhaseBudget/RecoveryDeadline.remainingMs structurally.
// It is a disposable SQL fixture executor, NOT an Auth/BFF domain transaction adapter.
export type Remaining = Readonly<{ remainingMs(): number }>;
export type TransactionHooks = Readonly<{
  afterRowLock(): void;
  beforeFinalMutation(): void;
  query<R extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<R>>;
}>;
export class Unconfirmed extends Error {
  readonly entry: Entry;
  constructor(entry: Entry) { super('JNP operation unconfirmed'); this.entry = entry; }
}
export async function protectedTransaction<T>(options: {
  fence: ExperimentFence; permit: Permit; settlementMarginMs: number; phase: Remaining;
  acquire(): Promise<Pick<PoolClient, 'query' | 'release'>>;
  run(hooks: TransactionHooks): Promise<T>;
  now?: () => number;
  association?: Readonly<Record<string, unknown>>;
}): Promise<T> {
  const { fence, permit, phase, settlementMarginMs: margin } = options;
  if (!Number.isSafeInteger(margin) || margin < 1 || margin >= 1000) throw Error('Measured settlement margin required');
  const now = options.now ?? (() => performance.now());
  const effective = () => {
    const remaining = Math.floor(Math.min(1500, phase.remainingMs(), fence.remainingMs(permit) - margin));
    if (!Number.isFinite(remaining)) throw Error('Invalid remaining budget');
    return remaining;
  };
  const initial = effective(); // Admission, before the fence/DB work.
  if (initial <= 0) throw Error('No authorized transaction budget');
  const end = now() + initial;
  const entry = fence.enterTransaction(permit, options.association); // Durable entry before acquisition/BEGIN.
  let client: Awaited<ReturnType<typeof options.acquire>> | undefined;
  let submitted = false, began = false, settled = false, acquisitionFailed = false;
  const check = () => {
    const remaining = Math.floor(Math.min(effective(), end - now()));
    if (remaining <= 0) throw Error('JNP permit or phase expired');
    return remaining;
  };
  try {
    try { client = await options.acquire(); } catch (error) { acquisitionFailed = true; throw error; }
    check();
    // Treat a lost BEGIN acknowledgement conservatively as possibly begun.
    began = true; await client.query('BEGIN');
    const query = async <R extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = []): Promise<QueryResult<R>> => {
      // Callbacks cannot submit their own transaction control or hide mutations in
      // a multi-statement string. This is deliberately NOT an arbitrary SQL sandbox.
      if (/;|\b(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|PREPARE)\b/i.test(sql)) throw Error('Transaction control belongs to fixture');
      const remaining = check();
      await client!.query("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)",
        [String(Math.max(1, Math.min(750, remaining))), String(Math.max(1, Math.min(250, remaining)))]);
      check();
      const result = await client!.query<R>(sql, values);
      check(); return result;
    };
    const value = await options.run(Object.freeze({ query, afterRowLock: check, beforeFinalMutation: check }));
    check(); // Immediately before COMMIT submission; not atomic physical-commit expiry.
    submitted = true;
    const result = await client.query('COMMIT');
    if (result.command !== 'COMMIT') throw Error('No commit acknowledgement');
    fence.settleTransaction(entry, { kind: 'COMMIT_CONFIRMED', evidenceId: 'ack:' + entry.permitId }); settled = true;
    check(); // Late committed result must not be disclosed as timely success.
    return value;
  } catch {
    if (!submitted) {
      if (acquisitionFailed || (client && !began)) {
        fence.settleTransaction(entry, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'not-started:' + entry.permitId }); settled = true;
      } else if (client) {
        try {
          const result = await client.query('ROLLBACK');
          if (result.command !== 'ROLLBACK') throw Error('No rollback acknowledgement');
          fence.settleTransaction(entry, { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'ack:' + entry.permitId }); settled = true;
        } catch { /* Failed rollback retains the external fence. */ }
      }
    }
    // A ROLLBACK after submitted COMMIT cannot prove that COMMIT did not happen.
    if (!settled) fence.uncertain(entry);
    throw new Unconfirmed(entry);
  } finally { client?.release(!settled); }
}
