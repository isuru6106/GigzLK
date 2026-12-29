import {
  BadRequestException, ConflictException, ForbiddenException, HttpException,
  NotFoundException, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { acceptedOfferSnapshot, type AcceptedOfferSource } from './contracts';
import { handoffBinding, rev, uuid, type HandoffBinding } from './cross-service-wire';

// Internal validation ports only, NOT a receiving wire schema or accepting
// registration. Shift provenance, persisted mapping and revision tokens are OPEN.
export type CrewOwnerWork = Readonly<{
  callerScope: string; operationId: string; requestId: string; invitationId: string;
  requesterId: string; workerId: string; roleId: string; shiftId: string; shiftRevision: string;
}>;
export type CrewOwnerAssociation = Readonly<{
  work: CrewOwnerWork; handoff: HandoffBinding; jobId: string; applicationId: string;
  jobRevision: number; applicationRevision: number;
  publisherAccountId: string; workerAccountId: string;
}>;
export type CrewOwnerEvidence = Readonly<{
  grantId: string; grantVersion: number; work: CrewOwnerWork;
  association: CrewOwnerAssociation | null;
}>;
export interface CrewOwnerAuthority {
  // A future reviewed host must independently verify caller/session, original
  // invocation and owner/delegation/shift provenance. Identifiers grant nothing.
  resolve(proof: unknown, work: CrewOwnerWork, signal: AbortSignal): Promise<{
    grantId: string; grantVersion: number; association: CrewOwnerAssociation | null;
    check(phase: 'READ' | 'DISCLOSURE', evidence: CrewOwnerEvidence): void;
  }>;
}
const unavailable = () => new ServiceUnavailableException({ code: 'DOMAIN_UNAVAILABLE' });
const conflict = () => new ConflictException({ code: 'CONFLICT' });
const missing = () => new NotFoundException({ code: 'NOT_FOUND' });
const opaque = (value: unknown, max: number): value is string => typeof value === 'string' &&
  value.length > 0 && value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join() !== [...keys].sort().join()) throw Error();
  return value as Record<string, unknown>;
}
function workCopy(value: unknown): CrewOwnerWork {
  const v = { ...object(value, ['callerScope', 'operationId', 'requestId', 'invitationId',
    'requesterId', 'workerId', 'roleId', 'shiftId', 'shiftRevision']) };
  if (!opaque(v.callerScope, 255) || !opaque(v.shiftRevision, 100) ||
      ['operationId', 'requestId', 'invitationId', 'requesterId', 'workerId', 'roleId', 'shiftId'].some(k => !uuid(v[k]))) throw Error();
  return Object.freeze({ ...v }) as CrewOwnerWork;
}
function associationCopy(value: unknown): CrewOwnerAssociation | null {
  if (value === null) return null; // Only an authorized absence may become 404.
  const a = { ...object(value, ['work', 'handoff', 'jobId', 'applicationId', 'jobRevision',
    'applicationRevision', 'publisherAccountId', 'workerAccountId']) };
  if (['jobId', 'applicationId', 'publisherAccountId', 'workerAccountId'].some(k => !uuid(a[k])) ||
      !rev(a.jobRevision) || !rev(a.applicationRevision) || a.publisherAccountId === a.workerAccountId) throw Error();
  return Object.freeze({ ...a, work: workCopy(a.work), handoff: handoffBinding(a.handoff) }) as CrewOwnerAssociation;
}
function sanitized(error: unknown): HttpException {
  const status = error instanceof HttpException ? error.getStatus() : 503;
  const body = error instanceof HttpException ? error.getResponse() : undefined;
  const code = body && typeof body === 'object' && 'code' in body ? body.code : undefined;
  if (code === 'SERVICE_AUTH_INVALID' || code === 'SERVICE_ACCESS_DENIED') return unavailable();
  return status === 401 && code === 'SESSION_INVALID' ? new UnauthorizedException({ code: 'SESSION_INVALID' })
    : status === 403 ? new ForbiddenException({ code: 'FORBIDDEN' })
    : status === 404 ? missing() : status === 409 ? conflict() : unavailable();
}
export class DeniedCrewOwnerAuthority implements CrewOwnerAuthority {
  async resolve(): Promise<never> { throw unavailable(); }
}
class DeniedOwnerSnapshot implements AcceptedOfferSource {
  async resolveAcceptedOffer(): Promise<never> { throw unavailable(); }
}
export class CrewOwnerSource {
  private inFlight = 0;
  private readonly resolve: CrewOwnerAuthority['resolve'];
  private readonly snapshot: AcceptedOfferSource['resolveAcceptedOffer'];
  private readonly timeoutMs: number;
  constructor(private readonly pool: Pool, authority: CrewOwnerAuthority = new DeniedCrewOwnerAuthority(),
    source: AcceptedOfferSource = new DeniedOwnerSnapshot(), timeoutMs = 3000) {
    if (typeof authority?.resolve !== 'function' || typeof source?.resolveAcceptedOffer !== 'function' ||
        !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3000) throw unavailable();
    this.resolve = authority.resolve.bind(authority); this.snapshot = source.resolveAcceptedOffer.bind(source);
    this.timeoutMs = timeoutMs;
  }
  async read(proof: unknown, input: unknown) {
    let work: CrewOwnerWork;
    try { work = workCopy(input); } catch { throw new BadRequestException({ code: 'INVALID_REQUEST' }); }
    if (this.inFlight >= 4) throw unavailable();
    this.inFlight++;
    const controller = new AbortController(), signal = controller.signal;
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const operation = (async () => {
      let grant;
      try { grant = await this.resolve(proof, work, signal); }
      catch (error) {
        // Absence/conflict before a captured grant is not authorized resource
        // disclosure. Authorized absence must carry a checked null association.
        if (error instanceof HttpException && [401, 403].includes(error.getStatus())) throw error;
        throw unavailable();
      }
      signal.throwIfAborted();
      if (!grant || !opaque(grant.grantId, 255) || !rev(grant.grantVersion) || typeof grant.check !== 'function') throw unavailable();
      const evidence: CrewOwnerEvidence = Object.freeze({ grantId: grant.grantId, grantVersion: grant.grantVersion,
        work, association: associationCopy(grant.association) });
      // Explicit evidence parameter prevents a shared mutable "current grant"
      // slot from merging independent identities. The host must use this snapshot.
      const requireCurrent = grant.check;
      const check = (phase: 'READ' | 'DISCLOSURE') => {
        signal.throwIfAborted();
        const result: unknown = requireCurrent(phase, evidence);
        if (result !== undefined) {
          if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {});
          throw unavailable();
        }
      };
      check('READ');
      const a = evidence.association;
      if (!a) { check('DISCLOSURE'); throw missing(); }
      if (Object.keys(work).some(k => work[k as keyof CrewOwnerWork] !== a.work[k as keyof CrewOwnerWork]) ||
          a.workerAccountId !== work.workerId || a.handoff.contractRevision !== 1) throw conflict();
      let accepted;
      // Owner source resolution is bounded, outside any SQL locks, and never
      // uses Crew-supplied acceptance/terms or invokes acceptance recording.
      let raw;
      try { raw = await this.snapshot(a.handoff.offerId); }
      catch { check('DISCLOSURE'); throw unavailable(); }
      check('READ');
      try { accepted = acceptedOfferSnapshot(raw, a.handoff.offerId); } catch { throw unavailable(); }
      if (!rev(accepted.jobRevision) || !rev(accepted.applicationRevision) || !rev(accepted.offerRevision)) throw unavailable();
      if (accepted.jobId !== a.jobId || accepted.applicationId !== a.applicationId ||
          accepted.publisherId !== a.publisherAccountId || accepted.workerId !== a.workerAccountId ||
          accepted.jobRevision !== a.jobRevision || accepted.applicationRevision !== a.applicationRevision ||
          accepted.offerRevision !== a.handoff.offerRevision) throw conflict();
      let rows;
      try {
        ({ rows } = await this.pool.query<{ contractId: string; assignmentId: string; publisherId: string; workerId: string; matches: boolean }>(
          `SELECT id AS "contractId",assignment_id AS "assignmentId",publisher_id AS "publisherId",worker_id AS "workerId",
           payload=$2::jsonb AS matches FROM accepted_contract WHERE source_offer_id=$1::uuid /* crew_owner_source_read */`,
          [a.handoff.offerId, JSON.stringify(accepted)],
        ));
      } catch { throw unavailable(); }
      check('DISCLOSURE');
      const row = rows[0];
      if (!row) throw missing();
      if (!row.matches || row.publisherId !== a.publisherAccountId || row.workerId !== a.workerAccountId) throw conflict();
      if (!uuid(row.contractId) || !uuid(row.assignmentId)) throw unavailable();
      // Native integer versions only, matching Contracts' immutable projection.
      // Deliberately NOT an AssignmentOutcome or opaque Crew confirmation token.
      return Object.freeze({ work, handoff: a.handoff, assignment: Object.freeze({
        assignmentId: row.assignmentId, contractId: row.contractId, state: 'CONTRACT_ACCEPTED' as const,
        revision: 1, acceptedContractRevision: 1,
      }) });
    })();
    void operation.then(() => { this.inFlight--; }, () => { this.inFlight--; });
    try {
      return await new Promise<Awaited<typeof operation>>((resolve, reject) => {
        const stop = () => reject(unavailable());
        operation.then(value => { signal.removeEventListener('abort', stop); resolve(value); }, error => {
          signal.removeEventListener('abort', stop); reject(sanitized(error));
        });
        if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      });
    } finally { clearTimeout(timer); controller.abort(); }
  }
}
