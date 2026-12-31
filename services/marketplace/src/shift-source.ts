import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';

export type ShiftIssue = Readonly<{ operationId: string; shiftId: string; jobId: string; expectedNativeRevision: number; expectedJobRevision: number }>;
export type ShiftReference = Readonly<{ shiftId: string; jobId: string; nativeRevision: number; jobRevision: number; shiftRevision: string; ownerEpoch: string }>;
type Permission = 'WRITE' | 'READ_CURRENT' | 'READ_HISTORY';
export type ShiftGrant = Readonly<{
  grantId: string; grantVersion: number; issuer: string; subject: string; audience: string; callerScope: string;
  accountId: string; publisherAccountId: string; ownerEpoch: string; expiresAt: number; permissions: readonly Permission[];
}>;
export type ShiftEvidence = Readonly<{ action: 'ISSUE' | 'READ'; input: ShiftIssue | ShiftReference; grant: ShiftGrant }>;
export interface ShiftAuthority {
  // Authenticate registered caller, current native session/delegation and exact
  // original resource, OUTSIDE SQL locks. This is not an accepting wire schema.
  admit(proof: unknown, action: 'ISSUE' | 'READ', input: ShiftIssue | ShiftReference, signal: AbortSignal): Promise<ShiftGrant>;
  // Synchronous, independently current authority + owner-supported settlement
  // fence. An application epoch or preflight result cannot approve itself.
  requireCurrent(phase: 'READ' | 'WRITE' | 'HISTORY' | 'PRE_COMMIT' | 'DISCLOSE', evidence: ShiftEvidence): void;
}
const unavailable = () => new ServiceUnavailableException({ code: 'DOMAIN_UNAVAILABLE' });
const conflict = () => new ConflictException({ code: 'CONFLICT' });
const missing = () => new NotFoundException({ code: 'NOT_FOUND' });
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const rev = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2147483647;
const text = (v: unknown): v is string => typeof v === 'string' && /^[\x21-\x7e]{1,255}$/.test(v) && v.trim() === v;
export function newShiftRevision(): string { return 'gzs1.' + randomBytes(32).toString('base64url'); }
export function validShiftRevision(v: unknown): v is string {
  if (typeof v !== 'string' || !/^gzs1\.[A-Za-z0-9_-]{43}$/.test(v)) return false;
  const b = Buffer.from(v.slice(5), 'base64url'); return b.length === 32 && b.toString('base64url') === v.slice(5);
}
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join() !== keys.sort().join()) throw Error();
  return value as Record<string, unknown>;
}
function grantCopy(value: unknown): ShiftGrant {
  const g = { ...exact(value, ['grantId','grantVersion','issuer','subject','audience','callerScope','accountId','publisherAccountId','ownerEpoch','expiresAt','permissions']) };
  if (![g.grantId,g.accountId,g.publisherAccountId,g.ownerEpoch].every(uuid) || !rev(g.grantVersion) ||
      ![g.issuer,g.subject,g.audience,g.callerScope].every(text) || !Number.isSafeInteger(g.expiresAt) ||
      !Array.isArray(g.permissions) || !g.permissions.length || new Set(g.permissions).size !== g.permissions.length ||
      g.permissions.some(v => !['WRITE','READ_CURRENT','READ_HISTORY'].includes(v))) throw unavailable();
  return Object.freeze({ ...g, permissions: Object.freeze([...g.permissions]) }) as ShiftGrant;
}
function snapshot(r: { shiftId: string; jobId: string; nativeRevision: number; jobRevision: number; ownerEpoch: string }, publisher: string) {
  return { schemaVersion: 'GIGZLK_CREW_SHIFT_OWNER_V1', shiftId: r.shiftId, jobId: r.jobId,
    publisherAccountId: publisher, nativeRevision: r.nativeRevision, jobRevision: r.jobRevision, ownerEpoch: r.ownerEpoch };
}
type Version = { shift_id: string; job_id: string; publisher_id: string; native_revision: number; job_revision: number; owner_epoch: string; shift_revision_token: string; snapshot?: unknown };
function projection(row: Version, verifySnapshot = true): ShiftReference {
  const r = { shiftId: row.shift_id, jobId: row.job_id, nativeRevision: row.native_revision,
    jobRevision: row.job_revision, shiftRevision: row.shift_revision_token, ownerEpoch: row.owner_epoch };
  if (![r.shiftId,r.jobId,r.ownerEpoch,row.publisher_id].every(uuid) || !rev(r.nativeRevision) || !rev(r.jobRevision) ||
      !validShiftRevision(r.shiftRevision) || (verifySnapshot && !isDeepStrictEqual(row.snapshot, snapshot(r,row.publisher_id)))) throw unavailable();
  return Object.freeze(r);
}
function safe(error: unknown): HttpException {
  if (error instanceof HttpException) {
    const body = error.getResponse(), code = body && typeof body === 'object' && 'code' in body ? body.code : undefined;
    if (error.getStatus() === 403 && code !== 'SERVICE_ACCESS_DENIED') return new ForbiddenException({ code: 'FORBIDDEN' });
    if (error.getStatus() === 404) return missing();
    if (error.getStatus() === 409) return conflict();
  }
  return unavailable();
}
export class DeniedShiftAuthority implements ShiftAuthority {
  async admit(): Promise<never> { throw unavailable(); }
  requireCurrent(): never { throw unavailable(); }
}
export class MarketplaceShiftSource {
  private inFlight = 0;
  private readonly admit: ShiftAuthority['admit'];
  private readonly current: ShiftAuthority['requireCurrent'];
  constructor(private readonly pool: Pool, authority: ShiftAuthority = new DeniedShiftAuthority(), private readonly timeoutMs = 3000) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3000 || typeof authority?.admit !== 'function' || typeof authority?.requireCurrent !== 'function') throw unavailable();
    this.admit = authority.admit.bind(authority); this.current = authority.requireCurrent.bind(authority);
  }
  issue(proof: unknown, value: unknown, signal: AbortSignal = new AbortController().signal) {
    let input: ShiftIssue;
    try {
      const v = { ...exact(value,['operationId','shiftId','jobId','expectedNativeRevision','expectedJobRevision']) };
      if (![v.operationId,v.shiftId,v.jobId].every(uuid) || !rev(v.expectedJobRevision) ||
          !Number.isInteger(v.expectedNativeRevision) || (v.expectedNativeRevision as number) < 0 || (v.expectedNativeRevision as number) >= 2147483647) throw Error();
      input = Object.freeze(v) as ShiftIssue;
    } catch { throw new BadRequestException({ code: 'INVALID_REQUEST' }); }
    return this.run(proof,'ISSUE',input,signal);
  }
  read(proof: unknown, value: unknown, signal: AbortSignal = new AbortController().signal) {
    let input: ShiftReference;
    try {
      const v = { ...exact(value,['shiftId','jobId','nativeRevision','jobRevision','shiftRevision','ownerEpoch']) };
      if (![v.shiftId,v.jobId,v.ownerEpoch].every(uuid) || !rev(v.nativeRevision) || !rev(v.jobRevision) || !validShiftRevision(v.shiftRevision)) throw Error();
      input = Object.freeze(v) as ShiftReference;
    } catch { throw new BadRequestException({ code: 'INVALID_REQUEST' }); }
    return this.run(proof,'READ',input,signal);
  }
  private async run(proof: unknown, action: 'ISSUE' | 'READ', input: ShiftIssue | ShiftReference, outer: AbortSignal): Promise<ShiftReference> {
    if (this.inFlight >= 4 || outer.aborted) throw unavailable();
    this.inFlight++;
    const controller = new AbortController(), signal = AbortSignal.any([outer,controller.signal]), end = performance.now()+this.timeoutMs;
    const timer = setTimeout(() => controller.abort(),this.timeoutMs);
    const work = (async () => {
      let grant: ShiftGrant;
      try { grant = grantCopy(await this.admit(proof,action,input,signal)); } catch (error) { throw safe(error); }
      const evidence: ShiftEvidence = Object.freeze({ action,input,grant });
      const check = (phase: Parameters<ShiftAuthority['requireCurrent']>[0]) => {
        signal.throwIfAborted(); if (performance.now() >= end || grant.expiresAt <= Date.now()) throw unavailable();
        const v: unknown = this.current(phase,evidence);
        if (v !== undefined) { if (typeof (v as { then?: unknown })?.then === 'function') void Promise.resolve(v).catch(() => {}); throw unavailable(); }
      };
      const permission = (p: Permission) => { if (!grant.permissions.includes(p)) throw new ForbiddenException({ code: 'FORBIDDEN' }); };
      permission(action === 'ISSUE' ? 'WRITE' : 'READ_CURRENT'); check(action === 'ISSUE' ? 'WRITE' : 'READ');
      let result: ShiftReference | undefined;
      let client: PoolClient | undefined, began = false, submitted = false, committed = false, destroy = false;
      try {
        client = await this.pool.connect(); check(action === 'ISSUE' ? 'WRITE' : 'READ');
        await client.query('BEGIN'); began = true;
        await client.query("SELECT set_config('lock_timeout','150ms',true),set_config('statement_timeout',$1,true)",[String(Math.max(1,Math.floor(Math.min(850,end-performance.now()))))]);
        const control = async (lock = false) => {
          const row = (await client!.query('SELECT enabled,owner_epoch'+(action === 'ISSUE'?',retained_operations,retained_operation_limit':'')+' FROM marketplace_shift_control WHERE id=true'+(lock?' FOR UPDATE':''))).rows[0];
          // Evaluate DB time AFTER acquiring/waiting for the control snapshot.
          const now = (await client!.query('SELECT clock_timestamp() AS now')).rows[0].now;
          if (!row?.enabled || row.owner_epoch !== grant.ownerEpoch || !(now instanceof Date) || now.getTime() >= grant.expiresAt) throw unavailable();
          check(action === 'ISSUE' ? 'WRITE' : 'READ'); return row;
        };
        const c = await control(action === 'ISSUE');
        if (action === 'ISSUE') {
          const v = input as ShiftIssue, ns = [grant.issuer,grant.subject,grant.audience,grant.callerScope,v.operationId];
          const old = (await client.query('SELECT o.actor_id,o.expected_native_revision,o.expected_job_revision,v.shift_id,v.job_id,v.publisher_id,v.native_revision,v.job_revision,v.owner_epoch,v.shift_revision_token,v.snapshot FROM marketplace_shift_operation o JOIN marketplace_shift_version v USING(shift_id,native_revision) WHERE caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5',ns)).rows[0];
          check('WRITE');
          if (old) {
            if (old.actor_id !== grant.accountId || old.publisher_id !== grant.publisherAccountId || old.shift_id !== v.shiftId || old.job_id !== v.jobId ||
                old.expected_native_revision !== v.expectedNativeRevision || old.expected_job_revision !== v.expectedJobRevision || old.owner_epoch !== grant.ownerEpoch) throw conflict();
            permission('READ_HISTORY'); check('HISTORY'); result = projection(old);
          } else {
            if (c.retained_operations >= c.retained_operation_limit) throw unavailable();
            // PostgreSQL row locks require a narrowly reviewed UPDATE privilege.
            // No grants are installed here; unprovisioned writers fail closed.
            const job = (await client.query('SELECT id,publisher_id,revision,state FROM marketplace_job WHERE id=$1 FOR SHARE',[v.jobId])).rows[0];
            await control(); check('WRITE');
            if (!job || job.publisher_id !== grant.publisherAccountId) throw missing();
            if (job.revision !== v.expectedJobRevision || job.state !== 'OPEN') throw conflict();
            const identity = (await client.query('SELECT job_id FROM marketplace_shift WHERE id=$1',[v.shiftId])).rows[0];
            if (identity && identity.job_id !== v.jobId) throw missing();
            const previous = (await client.query('SELECT v.native_revision,v.owner_epoch FROM marketplace_shift_current c JOIN marketplace_shift_version v USING(shift_id,native_revision) WHERE c.shift_id=$1',[v.shiftId])).rows[0];
            if ((previous?.native_revision ?? 0) !== v.expectedNativeRevision) throw conflict();
            if (previous && previous.owner_epoch !== grant.ownerEpoch) throw unavailable();
            if (!identity) await client.query('INSERT INTO marketplace_shift(id,job_id) VALUES($1,$2)',[v.shiftId,v.jobId]);
            const next = { shiftId:v.shiftId,jobId:v.jobId,jobRevision:v.expectedJobRevision,nativeRevision:v.expectedNativeRevision+1,ownerEpoch:grant.ownerEpoch };
            const token = newShiftRevision(); check('WRITE');
            await client.query('INSERT INTO marketplace_shift_version(shift_id,job_id,publisher_id,native_revision,job_revision,owner_epoch,shift_revision_token,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
              [v.shiftId,v.jobId,grant.publisherAccountId,next.nativeRevision,next.jobRevision,grant.ownerEpoch,token,JSON.stringify(snapshot(next,grant.publisherAccountId))]);
            check('WRITE');
            if (previous) await client.query('UPDATE marketplace_shift_current SET native_revision=$2 WHERE shift_id=$1',[v.shiftId,next.nativeRevision]);
            else await client.query('INSERT INTO marketplace_shift_current VALUES($1,$2)',[v.shiftId,next.nativeRevision]);
            await client.query('INSERT INTO marketplace_shift_operation(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id,actor_id,publisher_id,shift_id,job_id,expected_native_revision,expected_job_revision,native_revision,owner_epoch,grant_id,grant_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
              [...ns,grant.accountId,grant.publisherAccountId,v.shiftId,v.jobId,v.expectedNativeRevision,v.expectedJobRevision,next.nativeRevision,grant.ownerEpoch,grant.grantId,grant.grantVersion]);
            result = Object.freeze({ ...next,shiftRevision:token });
          }
        } else {
          const ref = input as ShiftReference;
          const row = (await client.query('SELECT v.shift_id,v.job_id,v.publisher_id,v.native_revision,v.job_revision,v.owner_epoch,v.shift_revision_token,j.revision AS current_job_revision FROM marketplace_shift_current c JOIN marketplace_shift_version v USING(shift_id,native_revision) JOIN marketplace_job j ON j.id=v.job_id WHERE c.shift_id=$1 AND j.publisher_id=$2 AND v.publisher_id=j.publisher_id',[ref.shiftId,grant.publisherAccountId])).rows[0];
          await control(); check('READ');
          if (!row || row.job_id !== ref.jobId) throw missing();
          // Immutable CHECK/owner validation binds the snapshot. Lookup needs
          // only provenance columns, never private snapshot SELECT permission.
          result = projection(row,false);
          if (row.owner_epoch !== grant.ownerEpoch) throw unavailable();
          if (!isDeepStrictEqual(result,ref) || row.current_job_revision !== ref.jobRevision) throw conflict();
        }
        await control(); check('PRE_COMMIT'); submitted = true;
        await client.query('COMMIT'); committed = true;
      } catch (error) {
        if (client && began && !submitted) { try { await client.query('ROLLBACK'); } catch { destroy = true; } }
        if (submitted && !committed) destroy = true; // Commit unknown: no rollback/replacement claim.
        throw safe(error);
      } finally { client?.release(destroy); }
      check('DISCLOSE'); if (!result) throw unavailable(); return result;
    })();
    void work.then(() => { this.inFlight--; }, () => { this.inFlight--; });
    try {
      return await new Promise<ShiftReference>((resolve,reject) => {
        const stop = () => reject(unavailable());
        work.then(v => { signal.removeEventListener('abort',stop); resolve(v); }, e => { signal.removeEventListener('abort',stop); reject(safe(e)); });
        if (signal.aborted) stop(); else signal.addEventListener('abort',stop,{once:true});
      });
    } finally { clearTimeout(timer); controller.abort(); }
  }
}
