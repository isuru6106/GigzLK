import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';

export type PublisherOwnerRequest = Readonly<{
  accountId: string; sessionId: string; invocationId: string; jobIds: readonly string[];
}>;
export interface PublisherOwnerAuthority {
  // Trusted owner host checks current native session/action AND the exact
  // captured invocation/grant locally. IDs and profile facts grant nothing.
  requireCurrent(request: PublisherOwnerRequest): void;
}
const unavailable = () => new ServiceUnavailableException({ code: 'MARKETPLACE_UNAVAILABLE' });
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export class PublisherJobsOwnerSource {
  private readonly current: PublisherOwnerAuthority['requireCurrent'];
  constructor(private readonly pool: Pick<Pool, 'query'>, authority?: PublisherOwnerAuthority) {
    this.current = authority?.requireCurrent?.bind(authority) ?? (() => { throw unavailable(); });
  }
  async read(input: PublisherOwnerRequest, signal: AbortSignal) {
    const request = Object.freeze({ accountId: input.accountId, sessionId: input.sessionId,
      invocationId: input.invocationId, jobIds: Object.freeze([...input.jobIds]) });
    const check = () => {
      signal.throwIfAborted();
      const result: unknown = this.current(request);
      if (result !== undefined) {
        if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {});
        throw unavailable();
      }
    };
    try {
      if (![request.accountId, request.sessionId, request.invocationId].every(uuid) || request.jobIds.length > 100 ||
          !request.jobIds.every(uuid) || new Set(request.jobIds).size !== request.jobIds.length) throw unavailable();
      check();
      // Owner database only. Call via a trusted bounded owner adapter; never give
      // BFF/other services direct database credentials. Empty pages still check authority.
      const result = await this.pool.query<{ jobId: string; publisherAccountId: string }>(
        'SELECT id AS "jobId",publisher_id AS "publisherAccountId" FROM marketplace_job WHERE id=ANY($1::uuid[]) AND publisher_id=$2::uuid /* publisher_owner_read */',
        [request.jobIds, request.accountId]);
      check();
      if (result.rows.length !== request.jobIds.length) throw new NotFoundException({ code: 'NOT_FOUND' });
      return Object.freeze(result.rows.map(row => Object.freeze({ ...row })));
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw unavailable();
    }
  }
}
