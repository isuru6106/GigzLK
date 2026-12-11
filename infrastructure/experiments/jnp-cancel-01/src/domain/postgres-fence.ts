import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
// @ts-expect-error Reuse the existing canonical immutable business-binding contract.
import { canonical, stableBusinessIdentity, serverText } from '../identity.mjs';
import type { Claim, AdmissionBinding } from '../../../../../apps/marketplace/server/auth/ports.ts';

export type AuthorityScope = Readonly<{ environment: string; incarnation: string; epoch: string; revision: string }>;
export type Evidence = Readonly<{ kind: 'COMMIT_CONFIRMED' | 'ROLLBACK_CONFIRMED'; evidenceId: string }>;
export type AdmissionScope = Claim & { binding: AdmissionBinding };
export interface JournalCodec<S> {
  copy(input: S): S;
  operationKey(input: S): string;
  scopeHash(input: S): string;
  ownerFence(input: S): number;
}
export type Ticket<S = AdmissionScope> = Readonly<{ ticketId: string; operationKey: string; scope: S;
  scopeHash: string; invocationId: string; ownerFence: number; stage: string; epoch: string;
  state: 'ACTIVE' | 'UNCERTAIN' | Evidence['kind']; evidenceId: string | null; attempts: number; manualReview: boolean }>;
export type Lease<S = AdmissionScope> = Readonly<{ ticket: Ticket<S>; id: string; version: string; worker: string }>;
export interface IndependentAuthority<S = AdmissionScope> {
  // Synchronous LOCAL snapshots, separately protected/owned. No network IO under locks.
  // Implementing this port is NOT delegated to the restored application/fence DB.
  assertCurrent(scope: AuthorityScope): void;
  assertSettlement(scope: AuthorityScope, ticket: Ticket<S>, evidence: Evidence, caller: string): void;
  assertRestore(scope: AuthorityScope, next: AuthorityScope): void;
}
const deny = () => Error('Domain fence unavailable');
const deniedAuthority = Object.freeze({ assertCurrent: () => { throw deny(); },
  assertSettlement: () => { throw deny(); }, assertRestore: () => { throw deny(); } });
const uuid = (v: string) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const hash = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
function synchronous(run: () => void): void {
  const result: unknown = run();
  if (result !== undefined) { if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {}); throw deny(); }
}
function immutable<T>(input: T): T {
  const freeze = (v: unknown): unknown => {
    if (v && typeof v === 'object') { for (const item of Object.values(v)) freeze(item); Object.freeze(v); } return v;
  };
  return freeze(JSON.parse(canonical(input))) as T;
}
const active = (t: { state: string }) => t.state === 'ACTIVE' || t.state === 'UNCERTAIN';
type Row = QueryResultRow;
function ticket<S>(row: Row): Ticket<S> {
  return immutable({ ticketId: row.ticket_id, operationKey: row.operation_key, scope: JSON.parse(JSON.stringify(row.scope)),
    scopeHash: row.scope_hash, invocationId: row.invocation_id, ownerFence: Number(row.owner_fence), stage: row.stage,
    epoch: row.epoch, state: row.state, evidenceId: row.evidence_id, attempts: row.attempts, manualReview: row.manual_review });
}
export function copyScope(input: Claim): Claim & { binding: AdmissionBinding } {
  if (!input || !('admission' in input.binding) || !serverText(input.jobId) || !Number.isSafeInteger(input.fence) || input.fence < 1) throw deny();
  const b = input.binding; stableBusinessIdentity(b);
  return Object.freeze({ jobId: input.jobId, fence: input.fence, binding: Object.freeze({
    callerIssuer: b.callerIssuer, serviceAudience: b.serviceAudience, application: b.application,
    contextBinding: b.contextBinding, operationId: b.operationId, bffEpoch: b.bffEpoch, selectionGeneration: b.selectionGeneration,
    operationFence: b.operationFence, admission: Object.freeze({ namespaceId: b.admission.namespaceId, epoch: b.admission.epoch, attemptComponent: b.admission.attemptComponent }),
  }) });
}
export class FenceUnconfirmed extends Error {
  constructor() { super('Fence operation unconfirmed; inspect the ORIGINAL ticket/operation identity'); }
}
const admissionCodec: JournalCodec<AdmissionScope> = Object.freeze({ copy: copyScope,
  operationKey: (scope: AdmissionScope) => stableBusinessIdentity(scope.binding), scopeHash: hash,
  ownerFence: (scope: AdmissionScope) => scope.fence });
export class PostgresFenceStore<S = AdmissionScope> {
  readonly domainAttachmentReady = false;
  private readonly pool: Pool;
  private readonly scope: AuthorityScope;
  private readonly authority: IndependentAuthority<S>;
  private readonly codec: JournalCodec<S>;
  private readonly budgets: Readonly<{ lockMs: number; statementMs: number; expectedRole: string; expectedDatabase: string }>;
  constructor(pool: Pool, scope: AuthorityScope, budgets: { lockMs: number; statementMs: number; expectedRole: string; expectedDatabase: string }, authority: IndependentAuthority<S> = deniedAuthority, codec: JournalCodec<S> = admissionCodec as unknown as JournalCodec<S>) {
    if (!serverText(scope.environment) || !uuid(scope.incarnation) || !uuid(scope.epoch) || !/^\d{1,18}$/.test(scope.revision) ||
      !serverText(budgets.expectedRole) || !serverText(budgets.expectedDatabase) || !Number.isSafeInteger(budgets.lockMs) ||
      !Number.isSafeInteger(budgets.statementMs) || budgets.lockMs < 1 || budgets.statementMs <= budgets.lockMs || budgets.statementMs > 2147483647) throw deny();
    if (![authority.assertCurrent,authority.assertSettlement,authority.assertRestore].every(fn => typeof fn === 'function' && fn.constructor.name !== 'AsyncFunction')) throw deny();
    this.pool = pool; this.scope = Object.freeze({ ...scope }); this.budgets = Object.freeze({ ...budgets });
    this.authority = Object.freeze({ assertCurrent: authority.assertCurrent.bind(authority), assertSettlement: authority.assertSettlement.bind(authority), assertRestore: authority.assertRestore.bind(authority) });
    this.codec = Object.freeze({ copy: codec.copy.bind(codec), operationKey: codec.operationKey.bind(codec), scopeHash: codec.scopeHash.bind(codec), ownerFence: codec.ownerFence.bind(codec) });
  }
  private current() { synchronous(() => this.authority.assertCurrent(this.scope)); }
  private decode(row: Row): Ticket<S> {
    const t = ticket<S>(row), scope = this.codec.copy(t.scope);
    if (this.codec.scopeHash(scope) !== t.scopeHash || this.codec.operationKey(scope) !== t.operationKey || this.codec.ownerFence(scope) !== t.ownerFence) throw deny();
    return t;
  }
  private async tx<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    this.current(); const client = await this.pool.connect(); let submitted = false, settled = false;
    try {
      const id = (await client.query(`SELECT current_user AS current,session_user AS session,current_database() AS db,
        r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls OR r.rolreplication OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
        OR EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='jnp_fence' AND nspowner=r.oid)
        OR EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='jnp_fence'::regnamespace AND relowner=r.oid)
        OR has_database_privilege(current_user,current_database(),'CREATE') OR has_database_privilege(current_user,current_database(),'TEMP')
        OR has_schema_privilege(current_user,'jnp_fence','CREATE') AS elevated
        FROM pg_roles r WHERE rolname=current_user`)).rows[0];
      if (!id || id.current !== this.budgets.expectedRole || id.session !== id.current || id.db !== this.budgets.expectedDatabase || id.elevated) throw deny();
      await client.query('BEGIN');
      await client.query("SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)", [String(this.budgets.lockMs), String(this.budgets.statementMs)]);
      const control = (await client.query('SELECT * FROM jnp_fence.control WHERE id=true FOR UPDATE')).rows[0];
      this.current();
      if (!control || control.environment !== this.scope.environment || control.incarnation !== this.scope.incarnation || control.epoch !== this.scope.epoch || String(control.revision) !== this.scope.revision) throw deny();
      const result = await run(client); this.current(); submitted = true;
      const ack = await client.query('COMMIT'); if (ack.command !== 'COMMIT') throw deny(); settled = true; return result;
    } catch (error) {
      if (!submitted) { try { settled = (await client.query('ROLLBACK')).command === 'ROLLBACK'; } catch { /* No settlement assertion. */ } }
      if (submitted || !settled) throw new FenceUnconfirmed();
      throw error;
    } finally { client.release(!settled); }
  }
  async enter(input: { ticketId: string; invocationId: string; stage: string; original: S }): Promise<Ticket<S>> {
    if (!uuid(input.ticketId) || !serverText(input.invocationId) || !/^[a-z][a-z0-9-]{0,63}$/.test(input.stage)) throw deny();
    const scope = this.codec.copy(input.original), operationKey = this.codec.operationKey(scope), scopeHash = this.codec.scopeHash(scope);
    const ownerFence = this.codec.ownerFence(scope);
    if (!/^[a-f0-9]{64}$/.test(operationKey) || !/^[a-f0-9]{64}$/.test(scopeHash) || !Number.isSafeInteger(ownerFence) || ownerFence < 1) throw deny();
    return this.tx(async c => {
      const prior = (await c.query('SELECT * FROM jnp_fence.tickets WHERE ticket_id=$1', [input.ticketId])).rows[0];
      if (prior) {
        if (prior.scope_hash !== scopeHash || prior.operation_key !== operationKey || prior.invocation_id !== input.invocationId || prior.stage !== input.stage || prior.epoch !== this.scope.epoch) throw deny();
        return this.decode(prior); // Authorized identical retry recovers original result, never a new invocation.
      }
      const capacity = await c.query('UPDATE jnp_fence.control SET active=active+1 WHERE id=true AND active<max_active RETURNING id');
      if (!capacity.rowCount) throw deny();
      return this.decode((await c.query(`INSERT INTO jnp_fence.tickets(ticket_id,operation_key,scope,scope_hash,invocation_id,owner_fence,stage,epoch,state)
        VALUES($1,$2,$3::jsonb,$4,$5,$6,$7,$8,'ACTIVE') RETURNING *`, [input.ticketId, operationKey, canonical(scope), scopeHash, input.invocationId, ownerFence, input.stage, this.scope.epoch])).rows[0]);
    });
  }
  async read(ticketId: string): Promise<Ticket<S> | null> {
    if (!uuid(ticketId)) throw deny();
    return this.tx(async c => { const row = (await c.query('SELECT * FROM jnp_fence.tickets WHERE ticket_id=$1', [ticketId])).rows[0]; return row ? this.decode(row) : null; });
  }
  private async exact(c: PoolClient, expected: Ticket<S>): Promise<Ticket<S>> {
    const row = (await c.query('SELECT * FROM jnp_fence.tickets WHERE ticket_id=$1 FOR UPDATE', [expected.ticketId])).rows[0];
    if (!row) throw deny(); const original = this.decode(row);
    if (original.scopeHash !== expected.scopeHash || this.codec.scopeHash(expected.scope) !== original.scopeHash || original.operationKey !== expected.operationKey ||
        original.invocationId !== expected.invocationId || original.ownerFence !== expected.ownerFence || original.stage !== expected.stage || original.epoch !== expected.epoch) throw deny();
    return original;
  }
  async uncertain(expected: Ticket<S>): Promise<void> {
    expected = immutable(expected);
    await this.tx(async c => { const t = await this.exact(c, expected); if (!active(t)) return;
      await c.query("UPDATE jnp_fence.tickets SET state='UNCERTAIN',updated_at=clock_timestamp() WHERE ticket_id=$1", [t.ticketId]); });
  }
  private async settle(c: PoolClient, t: Ticket<S>, evidence: Evidence, caller: string) {
    if (!evidence || !['COMMIT_CONFIRMED','ROLLBACK_CONFIRMED'].includes(evidence.kind) || !serverText(evidence.evidenceId) || !serverText(caller)) throw deny();
    synchronous(() => this.authority.assertSettlement(this.scope, t, evidence, caller));
    if (!active(t)) { if (t.state !== evidence.kind || t.evidenceId !== evidence.evidenceId) throw deny(); return t; }
    const updated = this.decode((await c.query(`UPDATE jnp_fence.tickets SET state=$2,evidence_id=$3,evidence_hash=$4,updated_at=clock_timestamp(),
      lease_id=NULL,lease_owner=NULL,lease_until=NULL WHERE ticket_id=$1 RETURNING *`, [t.ticketId, evidence.kind, evidence.evidenceId, hash(evidence)])).rows[0]);
    await c.query('UPDATE jnp_fence.control SET active=active-1 WHERE id=true'); return updated;
  }
  async confirm(expected: Ticket<S>, evidence: Evidence, caller: string): Promise<Ticket<S>> {
    expected = immutable(expected); evidence = immutable(evidence);
    return this.tx(async c => this.settle(c, await this.exact(c, expected), evidence, caller));
  }
  async claim(worker: string, leaseMs: number): Promise<Lease<S> | null> {
    if (!serverText(worker) || !Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 60000) throw deny();
    return this.tx(async c => {
      const row = (await c.query(`SELECT * FROM jnp_fence.tickets WHERE state IN ('ACTIVE','UNCERTAIN') AND NOT manual_review
        AND next_attempt_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp())
        ORDER BY created_at,ticket_id FOR UPDATE SKIP LOCKED LIMIT 1`)).rows[0];
      if (!row) return null;
      this.decode(row); // Reject a foreign namespace before leasing or changing evidence.
      const id = randomUUID(); const changed = (await c.query(`UPDATE jnp_fence.tickets SET lease_id=$2,lease_owner=$3,
        lease_version=lease_version+1,lease_until=clock_timestamp()+$4::double precision*interval '1 millisecond',attempts=attempts+1 WHERE ticket_id=$1 RETURNING *`, [row.ticket_id, id, worker, leaseMs])).rows[0];
      return Object.freeze({ ticket: this.decode(changed), id, version: String(changed.lease_version), worker });
    });
  }
  private async lease(c: PoolClient, lease: Lease<S>): Promise<Ticket<S>> {
    const t = await this.exact(c, lease.ticket);
    // Database clock sampled in a SEPARATE statement after the ticket lock wait.
    const row = (await c.query(`SELECT lease_id,lease_version,lease_owner,lease_until>clock_timestamp() AS current
      FROM jnp_fence.tickets WHERE ticket_id=$1`, [t.ticketId])).rows[0];
    if (!active(t) || !row.current || row.lease_id !== lease.id || String(row.lease_version) !== lease.version || row.lease_owner !== lease.worker) throw deny(); return t;
  }
  async reconcile(lease: Lease<S>, evidence: Evidence): Promise<Ticket<S>> {
    lease = immutable(lease); evidence = immutable(evidence);
    return this.tx(async c => this.settle(c, await this.lease(c, lease), evidence, lease.worker));
  }
  async defer(lease: Lease<S>, retryMs: number, maxAttempts: number): Promise<void> {
    if (!Number.isSafeInteger(retryMs) || retryMs < 1 || retryMs > 3600000 || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw deny();
    await this.tx(async c => { const t = await this.lease(c, lease);
      await c.query(`UPDATE jnp_fence.tickets SET state='UNCERTAIN',lease_id=NULL,lease_owner=NULL,lease_until=NULL,
        next_attempt_at=clock_timestamp()+$2::double precision*interval '1 millisecond',manual_review=attempts>=$3,updated_at=clock_timestamp() WHERE ticket_id=$1`, [t.ticketId, retryMs, maxAttempts]); });
  }
  async operatorRecovery(expected: Ticket<S>, evidence: Evidence, caller: string, operationId: string): Promise<Ticket<S>> {
    if (!serverText(caller) || !uuid(operationId)) throw deny();
    expected = immutable(expected); evidence = immutable(evidence);
    const binding = hash({ ticketId: expected.ticketId, scopeHash: expected.scopeHash, invocationId: expected.invocationId,
      ownerFence: expected.ownerFence, stage: expected.stage, operationKey: expected.operationKey, epoch: expected.epoch, evidence });
    return this.tx(async c => {
      const old = (await c.query('SELECT * FROM jnp_fence.recovery_operations WHERE caller=$1 AND operation_id=$2', [caller, operationId])).rows[0];
      const t = await this.exact(c, expected);
      // Fresh authority is required even for identical replay.
      synchronous(() => this.authority.assertSettlement(this.scope, t, evidence, caller));
      if (old) { if (old.binding_hash !== binding || old.ticket_id !== expected.ticketId) throw deny(); return Object.freeze(old.result) as Ticket<S>; }
      const result = await this.settle(c, t, evidence, caller);
      await c.query('INSERT INTO jnp_fence.recovery_operations VALUES($1,$2,$3,$4,$5::jsonb)', [caller, operationId, expected.ticketId, binding, canonical(result)]); return result;
    });
  }
  async transition(next: AuthorityScope): Promise<void> {
    next = immutable(next);
    if (next.environment !== this.scope.environment || !uuid(next.incarnation) || !uuid(next.epoch) || !/^\d{1,18}$/.test(next.revision) || BigInt(next.revision) <= BigInt(this.scope.revision)) throw deny();
    await this.tx(async c => {
      synchronous(() => this.authority.assertRestore(this.scope, next));
      // The aggregate counter is not sufficient restore evidence. A stale or
      // independently restored counter must never conceal retained tickets.
      const retained = (await c.query(`SELECT active,EXISTS(SELECT 1 FROM jnp_fence.tickets
        WHERE state IN ('ACTIVE','UNCERTAIN')) AS unresolved FROM jnp_fence.control WHERE id=true`)).rows[0];
      if (!retained || retained.active !== 0 || retained.unresolved) throw deny();
      await c.query('INSERT INTO jnp_fence.epochs VALUES($1,$2)', [next.epoch, next.revision]);
      await c.query('UPDATE jnp_fence.control SET incarnation=$1,epoch=$2,revision=$3 WHERE id=true', [next.incarnation, next.epoch, next.revision]);
    });
  }
}
