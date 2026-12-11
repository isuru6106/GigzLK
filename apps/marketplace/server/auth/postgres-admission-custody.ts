import 'server-only';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { admissionReference, wireText } from './admission-recovery.ts';
import type { AdmissionBinding, AdmissionCancellation, Claim, CustodyStore, PreAdmissionBinding } from './ports.ts';

export type CustodyBudgets = Readonly<{
  acquireMs: number; transactionMs: number; statementMs: number; lockMs: number;
  leaseMs: number; maxInFlight: number;
}>;
export interface CustodyRestoreFence {
  // Must be independently protected from the restored DB and manifest. This
  // synchronous local gate must not perform network IO while holding locks.
  assertCurrent(bffEpoch: string): void;
}
// Proposed server-only domain attachment for joint review with #293/#295.
// The provider owns the durable entry/permit and authoritative reconciliation.
// Validation is synchronous/local. Entry and settlement may await durable I/O
// before acquisition or after native SQL settlement, never under business locks.
export type CustodyTransactionContext = Readonly<{
  operation: 'reserve' | 'prepare' | 'disable' | 'claim' | 'disable-and-claim' | 'current' | 'disabled' | 'complete';
  binding: PreAdmissionBinding | AdmissionBinding;
  claim: Claim | null;
}>;
export type CustodyTransactionHooks = Readonly<{
  remainingMs?(): number; // Local min(phase, permit-minus-margin, original horizon).
  afterRowLock(): void;
  beforeFinalMutation(): void;
  beforeCommit(): void;
  writeReceipt?(query: <R extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]) => Promise<R[]>): Promise<void>;
  settleTransaction(outcome: 'COMMIT_CONFIRMED' | 'ROLLBACK_CONFIRMED' | 'NOT_STARTED'): void | Promise<void>;
  afterCommit(): void; // Withhold late disclosure, after recording the known commit.
  uncertain(): void | Promise<void>;
}>;
export interface CustodyTransactionLifecycle {
  // Must durably enter before pool acquisition. A throw must not orphan an
  // unreported entry; entry capabilities remain owned by this provider.
  enterTransaction(context: CustodyTransactionContext): CustodyTransactionHooks | Promise<CustodyTransactionHooks>;
}
function pendingEntry(input: CustodyTransactionHooks | Promise<CustodyTransactionHooks> | undefined): input is Promise<CustodyTransactionHooks> {
  return !!input && typeof (input as { then?: unknown }).then === 'function';
}
function localCheck(run: () => void): void {
  const value: unknown = run();
  if (value !== undefined) {
    if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {});
    throw Error('Synchronous custody authority required');
  }
}
const denyRestore: CustodyRestoreFence = Object.freeze({ assertCurrent() { throw Error('Custody unavailable'); } });
const denied = async (): Promise<never> => { throw Error('Custody operation unavailable'); };
type Row = QueryResultRow & {
  binding: PreAdmissionBinding; admission: AdmissionBinding['admission'] | null;
  job_id: string; lease_fence: string; lease_until: Date | null;
  disabled_at: Date | null; deleted_at: Date | null; completed_at: Date | null;
  recovery_pending: boolean; has_ciphertext: boolean; current_lease: boolean;
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
function operation(input: PreAdmissionBinding): PreAdmissionBinding {
  if (!input || input.application !== 'MARKETPLACE' ||
    ![input.callerIssuer, input.serviceAudience, input.contextBinding, input.operationId, input.bffEpoch].every(wireText) ||
    ['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(input.serviceAudience) ||
    !Number.isSafeInteger(input.selectionGeneration) || input.selectionGeneration < 0 ||
    !Number.isSafeInteger(input.operationFence) || input.operationFence < 0) throw Error('Custody unavailable');
  return Object.freeze({ callerIssuer: input.callerIssuer, serviceAudience: input.serviceAudience, application: input.application,
    contextBinding: input.contextBinding, operationId: input.operationId, bffEpoch: input.bffEpoch,
    selectionGeneration: input.selectionGeneration, operationFence: input.operationFence });
}
function admission(input: AdmissionBinding): AdmissionBinding {
  const b = operation(input); admissionReference(input);
  return Object.freeze({ ...b, admission: Object.freeze({ namespaceId: input.admission.namespaceId,
    epoch: input.admission.epoch, attemptComponent: input.admission.attemptComponent }) });
}
function claimCopy(input: Claim): Claim & { binding: AdmissionBinding } {
  if (!input || !('admission' in input.binding) || !wireText(input.jobId) ||
    !Number.isSafeInteger(input.fence) || input.fence < 1) throw Error('Custody unavailable');
  return Object.freeze({ binding: admission(input.binding), jobId: input.jobId, fence: input.fence });
}

// Cancellation-only durable adapter. No access-token activation, selection,
// known-attempt logout, browser delivery, automatic migration or accepting gate.
export class PostgresAdmissionCustody implements CustodyStore {
  private readonly pool: Pool;
  private readonly budgets: CustodyBudgets;
  private readonly restore: CustodyRestoreFence;
  private readonly lifecycle?: CustodyTransactionLifecycle;
  private inFlight = 0;
  private quarantined = 0;
  constructor(pool: Pool, budgets: CustodyBudgets, restore: CustodyRestoreFence = denyRestore, lifecycle?: CustodyTransactionLifecycle) {
    if (Object.values(budgets).length !== 6 || Object.values(budgets).some(n => !Number.isSafeInteger(n) || n < 1 || n > 2147483647) ||
      budgets.maxInFlight > 64 || budgets.lockMs >= budgets.statementMs || budgets.statementMs >= budgets.transactionMs ||
      !pool.options.connectionTimeoutMillis || pool.options.connectionTimeoutMillis > budgets.acquireMs ||
      !pool.options.query_timeout || pool.options.query_timeout > budgets.transactionMs ||
      pool.options.query_timeout <= budgets.statementMs || !pool.options.max || pool.options.max > budgets.maxInFlight) throw Error('Invalid custody budgets');
    this.pool = pool; this.budgets = Object.freeze({ ...budgets });
    this.restore = Object.freeze({ assertCurrent: restore.assertCurrent.bind(restore) });
    this.lifecycle = lifecycle && Object.freeze({ enterTransaction: lifecycle.enterTransaction.bind(lifecycle) });
  }
  capacity() { return Object.freeze({ inFlight: this.inFlight, quarantined: this.quarantined }); }

  private async transaction<T>(binding: PreAdmissionBinding, run: (query: <R extends QueryResultRow = Row>(sql: string, values?: unknown[]) => Promise<R[]>, capacity: number) => Promise<T>,
    operation: CustodyTransactionContext['operation'], claim: Claim | null = null): Promise<T> {
    this.restore.assertCurrent(binding.bffEpoch);
    if (this.inFlight >= this.budgets.maxInFlight) throw Error('Custody capacity exhausted');
    this.inFlight++;
    let client: PoolClient | undefined, settled = false, submitted = false, began = false;
    let hooks: CustodyTransactionHooks | undefined;
    try {
      const candidate = this.lifecycle?.enterTransaction(Object.freeze({ operation, binding, claim }));
      // Synchronous providers retain immediate method capture before any yield.
      const entered = pendingEntry(candidate) ? await candidate : candidate;
      if (this.lifecycle && !entered) throw Error('Custody lifecycle unavailable');
      // Capture methods before asynchronous work; mutation of a provider object
      // must not replace this invocation's entry capability.
      if (entered) hooks = Object.freeze({ afterRowLock: entered.afterRowLock.bind(entered),
        remainingMs: entered.remainingMs?.bind(entered),
        beforeFinalMutation: entered.beforeFinalMutation.bind(entered), beforeCommit: entered.beforeCommit.bind(entered),
        writeReceipt: entered.writeReceipt?.bind(entered),
        settleTransaction: entered.settleTransaction.bind(entered), afterCommit: entered.afterCommit.bind(entered), uncertain: entered.uncertain.bind(entered) });
      let end = performance.now() + this.budgets.transactionMs;
      const remaining = () => {
        const local: unknown = hooks?.remainingMs?.();
        if (hooks?.remainingMs && (typeof local !== 'number' || !Number.isFinite(local) || local < 1)) {
          if (typeof (local as { then?: unknown })?.then === 'function') void Promise.resolve(local).catch(() => {});
          throw Error('Custody permit unavailable');
        }
        const left = Math.floor(Math.min(end - performance.now(), typeof local === 'number' ? local : this.budgets.transactionMs));
        if (left < 1) throw Error('Custody deadline'); return left;
      };
      if (hooks?.remainingMs) end = performance.now() + remaining();
      remaining();
      // Native pool acquisition remains counted until its promise settles. A
      // phase timeout is not evidence that underlying work/capacity disappeared.
      client = await this.pool.connect();
      if (!hooks?.remainingMs) end = performance.now() + this.budgets.transactionMs; // Legacy contract unchanged.
      remaining(); // Never submit BEGIN after a bounded provider expired in the pool wait.
      const raw = <R extends QueryResultRow = Row>(sql: string, values: unknown[], left = remaining()) => {
        if (!hooks?.remainingMs) return client!.query<R>(sql, values);
        const config: import('pg').QueryConfig<unknown[]> & { query_timeout: number } = { text: sql, values, query_timeout: left };
        return client!.query<R>(config);
      };
      const query = async <R extends QueryResultRow = Row>(sql: string, values: unknown[] = []): Promise<R[]> => {
        this.restore.assertCurrent(binding.bffEpoch);
        const left = remaining();
        if (hooks?.remainingMs && sql !== 'BEGIN') {
          await raw("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)",
            [String(Math.min(this.budgets.statementMs, left)), String(Math.min(this.budgets.lockMs, left))], left);
          remaining(); // Configuration itself can wait; recheck before actual mutation.
        }
        if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql) && hooks) localCheck(hooks.beforeFinalMutation);
        const result = await raw<R>(sql, values);
        if (/\bFOR UPDATE\b/i.test(sql) && hooks) localCheck(hooks.afterRowLock);
        this.restore.assertCurrent(binding.bffEpoch);
        remaining();
        return result.rows;
      };
      began = true; await query('BEGIN');
      await query("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true),set_config('idle_in_transaction_session_timeout',$3,true)",
        [String(Math.min(this.budgets.statementMs, remaining())), String(Math.min(this.budgets.lockMs, remaining())), String(this.budgets.transactionMs)]);
      const control = await query<{ epoch: string; max_records: number }>('SELECT epoch,max_records FROM bff_admission_control WHERE id=1 AND enabled FOR UPDATE');
      if (control.length !== 1 || control[0].epoch !== binding.bffEpoch) throw Error('Custody unavailable');
      const value = await run(query, control[0].max_records);
      await hooks?.writeReceipt?.(query); // SQL through this SAME leased transaction.
      this.restore.assertCurrent(binding.bffEpoch);
      remaining();
      if (hooks) localCheck(hooks.beforeCommit); // No await before native COMMIT.
      const commitRemaining = remaining();
      submitted = true;
      const committed = await raw('COMMIT', [], commitRemaining);
      if (committed.command !== 'COMMIT') throw Error('Custody commit unconfirmed');
      await hooks?.settleTransaction('COMMIT_CONFIRMED'); settled = true;
      if (hooks) localCheck(hooks.afterCommit);
      // Settlement is recorded even if the acknowledged commit arrived late.
      this.restore.assertCurrent(binding.bffEpoch);
      if (performance.now() >= end) throw Error('Custody deadline');
      return value;
    } catch {
      // A lost COMMIT acknowledgement does not imply rollback. Retain the row
      // and report uncertainty even if the transaction actually committed.
      if (!submitted) {
        try {
          if (client && began) {
            const rollback = await client.query('ROLLBACK');
            if (rollback.command !== 'ROLLBACK') throw Error('Custody rollback unconfirmed');
            await hooks?.settleTransaction('ROLLBACK_CONFIRMED');
          } else await hooks?.settleTransaction('NOT_STARTED');
          settled = true;
        } catch { /* Unknown settlement or journal failure retains capacity. */ }
      }
      if (!settled) { try { await hooks?.uncertain(); } catch { /* The external entry must remain unresolved. */ } }
      throw Error('Custody unavailable');
    } finally {
      client?.release(!settled);
      // Do not free a slot merely because a client timeout/socket error fired.
      // Unknown DB settlement consumes it until operator-reviewed recovery.
      if (settled) this.inFlight--; else this.quarantined++;
    }
  }
  private async row(query: <R extends QueryResultRow = Row>(sql: string, values?: unknown[]) => Promise<R[]>, b: PreAdmissionBinding): Promise<Row | undefined> {
    const rows = await query(`SELECT *,custody_ciphertext IS NOT NULL AS has_ciphertext FROM bff_admission_custody
      WHERE caller_issuer=$1 AND context_binding=$2 FOR UPDATE`, [b.callerIssuer, b.contextBinding]);
    const row = rows[0];
    if (row && !same(operation(row.binding), operation(b))) throw Error('Original operation mismatch');
    if (!row) return undefined;
    // SELECT projections can be evaluated before a FOR UPDATE wait. Sample the
    // database clock in a separate statement only after the row lock is held.
    const lease = await query<{ current_lease: boolean }>(`SELECT lease_until>clock_timestamp() AS current_lease
      FROM bff_admission_custody WHERE caller_issuer=$1 AND context_binding=$2`, [b.callerIssuer, b.contextBinding]);
    return { ...row, current_lease: lease[0]?.current_lease === true };
  }
  private matching(row: Row | undefined, b: AdmissionBinding): row is Row {
    return !!row && !!row.admission && same(admission({ ...row.binding, admission: row.admission }), b);
  }
  private current(row: Row | undefined, c: Claim & { binding: AdmissionBinding }): row is Row {
    return this.matching(row, c.binding) && row.job_id === c.jobId && Number(row.lease_fence) === c.fence && row.current_lease === true;
  }
  async reserve(input: PreAdmissionBinding): Promise<'RESERVED' | 'DUPLICATE' | 'FENCED'> {
    const b = operation(input);
    return this.transaction(b, async (query, capacity) => {
      const row = await this.row(query, b);
      if (row) return row.disabled_at ? 'FENCED' : 'DUPLICATE';
      const count = await query<{ n: number }>('SELECT count(*)::integer AS n FROM bff_admission_custody');
      if (count[0].n >= capacity) throw Error('Custody full');
      await query('INSERT INTO bff_admission_custody(caller_issuer,context_binding,binding,job_id) VALUES($1,$2,$3::jsonb,$4::uuid)',
        [b.callerIssuer, b.contextBinding, JSON.stringify(b), randomUUID()]);
      return 'RESERVED';
    }, 'reserve');
  }
  async prepareAdmission(input: AdmissionBinding): Promise<'COMMITTED' | 'FENCED' | 'UNCERTAIN'> {
    try {
      const b = admission(input);
      return await this.transaction(b, async query => {
        const row = await this.row(query, b);
        if (!row || row.disabled_at) return 'FENCED';
        if (row.admission) return this.matching(row, b) ? 'COMMITTED' : 'FENCED';
        await query('UPDATE bff_admission_custody SET admission=$3::jsonb WHERE caller_issuer=$1 AND context_binding=$2',
          [b.callerIssuer, b.contextBinding, JSON.stringify(b.admission)]);
        return 'COMMITTED' as const;
      }, 'prepare');
    } catch { return 'UNCERTAIN'; }
  }
  // Internal cancellation writer, not a browser/logout authority resolver. A
  // separately authorized worker must invoke it for the persisted original scope.
  async disableAdmission(input: AdmissionBinding): Promise<'COMMITTED' | 'UNCERTAIN'> {
    try {
      const b = admission(input);
      return await this.transaction(b, async query => {
        const row = await this.row(query, b);
        if (!this.matching(row, b)) throw Error('Missing original scope');
        if (!row.disabled_at) await query(`UPDATE bff_admission_custody SET disabled_at=clock_timestamp(),
          deleted_at=clock_timestamp(),custody_ciphertext=NULL WHERE caller_issuer=$1 AND context_binding=$2`, [b.callerIssuer, b.contextBinding]);
        return 'COMMITTED' as const;
      }, 'disable');
    } catch { return 'UNCERTAIN'; }
  }
  async claimAdmission(input: AdmissionBinding): Promise<Claim | null> {
    try {
      const b = admission(input);
      return await this.transaction(b, async query => {
        const row = await this.row(query, b);
        if (!this.matching(row, b) || !row.disabled_at || !row.deleted_at || row.has_ciphertext || row.current_lease) return null;
        const changed = await query(`UPDATE bff_admission_custody SET lease_fence=lease_fence+1,
          lease_until=clock_timestamp()+$3::double precision*interval '1 millisecond'
          WHERE caller_issuer=$1 AND context_binding=$2 RETURNING job_id,lease_fence`, [b.callerIssuer, b.contextBinding, this.budgets.leaseMs]);
        return Object.freeze({ binding: b, jobId: changed[0].job_id, fence: Number(changed[0].lease_fence) });
      }, 'claim');
    } catch { return null; }
  }
  // Atomically disable/delete and acquire the original recovery lease. Useful
  // when the authorized cancellation worker owns both local transitions.
  async disableAndClaimAdmission(input: AdmissionBinding): Promise<Claim | null> {
    try {
      const b = admission(input);
      return await this.transaction(b, async query => {
        const row = await this.row(query, b);
        if (!this.matching(row, b) || row.current_lease) return null;
        const changed = await query(`UPDATE bff_admission_custody SET disabled_at=COALESCE(disabled_at,clock_timestamp()),
          deleted_at=COALESCE(deleted_at,clock_timestamp()),custody_ciphertext=NULL,lease_fence=lease_fence+1,
          lease_until=clock_timestamp()+$3::double precision*interval '1 millisecond'
          WHERE caller_issuer=$1 AND context_binding=$2 RETURNING job_id,lease_fence`,
        [b.callerIssuer, b.contextBinding, this.budgets.leaseMs]);
        return Object.freeze({ binding: b, jobId: changed[0].job_id, fence: Number(changed[0].lease_fence) });
      }, 'disable-and-claim');
    } catch { return null; }
  }
  async isCurrentClaim(input: Claim): Promise<boolean> {
    try { const c = claimCopy(input); return await this.transaction(c.binding, async query => this.current(await this.row(query, c.binding), c), 'current', c); }
    catch { return false; }
  }
  async isDisabledForRecovery(input: Claim): Promise<boolean> {
    try {
      const c = claimCopy(input);
      return await this.transaction(c.binding, async query => {
        const row = await this.row(query, c.binding);
        return this.current(row, c) && !!row.disabled_at && !!row.deleted_at && !row.has_ciphertext;
      }, 'disabled', c);
    } catch { return false; }
  }
  async complete(input: Claim, confirmation?: AdmissionCancellation): Promise<boolean> {
    try {
      const c = claimCopy(input), reference = admissionReference(c.binding);
      const keys = [...Object.keys(reference), 'status'];
      if (!confirmation || confirmation.status !== 'AUTH_ADMISSION_CANCELLED' || Object.keys(confirmation).length !== keys.length ||
        !keys.every(key => Object.hasOwn(confirmation, key)) ||
        Object.entries(reference).some(([key, value]) => confirmation[key as keyof AdmissionCancellation] !== value)) return false;
      return await this.transaction(c.binding, async query => {
        const row = await this.row(query, c.binding);
        if (!this.current(row, c) || !row.disabled_at || !row.deleted_at || row.has_ciphertext) return false;
        const changed = await query(`UPDATE bff_admission_custody SET completed_at=COALESCE(completed_at,clock_timestamp()),
          auth_status='AUTH_ADMISSION_CANCELLED',recovery_pending=false
          WHERE caller_issuer=$1 AND context_binding=$2 AND job_id=$3::uuid AND lease_fence=$4
          AND lease_until>clock_timestamp() RETURNING job_id`, [c.binding.callerIssuer, c.binding.contextBinding, c.jobId, c.fence]);
        return changed.length === 1;
      }, 'complete', c);
    } catch { return false; }
  }
  // Unsupported credential and known-attempt paths remain closed. This adapter
  // is not a full login custody implementation or permission to activate one.
  associateAttempt = denied;
  activate = denied;
  select = denied;
  disable = denied;
  claim = denied;
}
