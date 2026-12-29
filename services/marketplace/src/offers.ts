import {
  BadRequestException, ConflictException, NotFoundException, UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type { MarketplacePrincipal } from './marketplace';
import { offerAuthorization, type OfferMutationAuthority } from './offer-mutation-authority';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = `id, request_id AS "requestId", job_id AS "jobId",
  application_id AS "applicationId", publisher_id AS "publisherId", worker_id AS "workerId",
  job_revision AS "jobRevision", application_revision AS "applicationRevision", terms,
  gross_minor::text AS "grossMinor", currency, expires_at AS "expiresAt",
  state, revision, accepted_at AS "acceptedAt"`;
interface Offer {
  id: string; requestId: string; jobId: string; applicationId: string;
  publisherId: string; workerId: string; jobRevision: number; applicationRevision: number;
  terms: string; grossMinor: string; currency: 'LKR'; expiresAt: Date;
  state: 'PENDING' | 'ACCEPTED' | 'DECLINED'; revision: number; acceptedAt: Date | null;
}

function actor(principal: MarketplacePrincipal) {
  if (principal?.audience !== 'MARKETPLACE' || typeof principal.accountId !== 'string' ||
      !uuid.test(principal.accountId)) throw new UnauthorizedException();
  return principal.accountId.toLowerCase();
}

function revision(value: number) {
  if (!Number.isInteger(value) || value < 1 || value >= 2147483647) {
    throw new BadRequestException('Invalid revision');
  }
}

export class Offers {
  constructor(private readonly pool: Pool, private readonly mutationAuthority?: OfferMutationAuthority) {}

  async listOwn(principal: MarketplacePrincipal, limit = 20, after?: string) {
    const accountId = actor(principal);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (after !== undefined && (typeof after !== 'string' || !uuid.test(after)))) {
      throw new BadRequestException('Invalid pagination');
    }
    try {
      const result = await this.pool.query<Offer & {expired:boolean}>(
        `SELECT ${columns}, (state = 'PENDING' AND expires_at <= clock_timestamp()) AS expired
         FROM marketplace_offer WHERE (publisher_id = $1::uuid OR worker_id = $1::uuid)
         AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3`,
        [accountId, after ?? null, limit + 1],
      );
      const items = result.rows.slice(0, limit);
      return {items, nextCursor:result.rows.length > limit ? items.at(-1)!.id : null};
    } catch {
      throw new ServiceUnavailableException({code:'MARKETPLACE_UNAVAILABLE',message:'Offers are unavailable'});
    }
  }

  private async transaction<T>(action: (client: PoolClient) => Promise<T>, disclose: () => void, beforeCommit: () => void) {
    const client = await this.pool.connect();
    let discard = false, committed = false;
    try {
      await client.query('BEGIN');
      const result = await action(client);
      beforeCommit();
      disclose();
      await client.query('COMMIT'); committed = true;
      disclose();
      return result;
    } catch (error) {
      if (!committed) { try { await client.query('ROLLBACK'); } catch { discard = true; } }
      if ((error as { code?: string }).code === '23505') throw new ConflictException('Offer identity already used');
      throw error;
    } finally { client.release(discard); }
  }

  async create(principal: MarketplacePrincipal, input: {
    requestId: string; applicationId: string; expectedJobRevision: number;
    expectedApplicationRevision: number; terms: string; grossMinor: string;
    currency: 'LKR'; expiresAt: string;
  }): Promise<Offer> {
    const publisherId = actor(principal);
    if (!input) throw new BadRequestException('Offer required');
    const { requestId, applicationId, expectedJobRevision, expectedApplicationRevision,
      terms, grossMinor, currency, expiresAt } = input;
    if (!uuid.test(requestId) || !uuid.test(applicationId) ||
        typeof terms !== 'string' || !terms.trim() || terms.length > 4000 ||
        !terms.isWellFormed() || terms.includes('\0') ||
        typeof grossMinor !== 'string' || !/^[1-9][0-9]{0,9}$/.test(grossMinor) ||
        BigInt(grossMinor) > 2147483647n || currency !== 'LKR' ||
        typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) {
      throw new BadRequestException('Invalid offer terms');
    }
    revision(expectedJobRevision);
    revision(expectedApplicationRevision);
    const expiry = new Date(expiresAt);
    let changed = false;
    const pinned = Object.freeze({ ...principal });
    const check = (phase: 'MUTATION' | 'DISCLOSURE') => offerAuthorization(this.mutationAuthority, { principal: pinned, operation: 'CREATE_OFFER', resourceId: applicationId.toLowerCase(), expectedRevision: expectedApplicationRevision, phase });
    check('DISCLOSURE');
    return this.transaction(async client => {
      // All hiring writes lock job, application, then offer.
      const reference = await client.query<{ job_id: string }>(
        'SELECT job_id FROM marketplace_application WHERE id = $1', [applicationId],
      );
      if (!reference.rows[0]) throw new NotFoundException('Application unavailable');
      const job = (await client.query(
        'SELECT id, publisher_id, state, revision FROM marketplace_job WHERE id = $1 FOR UPDATE',
        [reference.rows[0].job_id],
      )).rows[0];
      const application = (await client.query(
        'SELECT applicant_id, state, revision FROM marketplace_application WHERE id = $1 FOR UPDATE',
        [applicationId],
      )).rows[0];
      if (!job || job.publisher_id !== publisherId || !application) throw new NotFoundException('Application unavailable');
      check('DISCLOSURE');
      const previous = (await client.query<Offer>(
        `SELECT ${columns} FROM marketplace_offer WHERE publisher_id = $1 AND request_id = $2`,
        [publisherId, requestId],
      )).rows[0];
      if (previous) {
        if (previous.applicationId !== applicationId.toLowerCase() ||
            previous.jobRevision !== expectedJobRevision ||
            previous.applicationRevision !== expectedApplicationRevision ||
            previous.terms !== terms.trim() || previous.grossMinor !== grossMinor ||
            previous.expiresAt.getTime() !== expiry.getTime()) throw new ConflictException('Offer request already used');
        return previous;
      }
      if (job.state !== 'OPEN' || job.revision !== expectedJobRevision ||
          application.revision !== expectedApplicationRevision ||
          !['SUBMITTED', 'SHORTLISTED'].includes(application.state)) throw new ConflictException('Application or job changed');
      check('MUTATION'); changed = true;
      const { rows } = await client.query<Offer>(
        `INSERT INTO marketplace_offer
         (id, request_id, job_id, application_id, publisher_id, worker_id, job_revision,
          application_revision, terms, gross_minor, currency, expires_at)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
         WHERE $12::timestamptz > clock_timestamp()
         RETURNING ${columns}`,
        [randomUUID(), requestId, job.id, applicationId, publisherId, application.applicant_id,
          expectedJobRevision, expectedApplicationRevision, terms.trim(), grossMinor, currency, expiry],
      );
      if (!rows[0]) throw new ConflictException('Offer deadline elapsed');
      return rows[0];
    }, () => check('DISCLOSURE'), () => { if (changed) check('MUTATION'); });
  }

  async decide(principal: MarketplacePrincipal, offerId: string, expectedRevision: number,
    action: 'ACCEPT' | 'DECLINE'): Promise<Offer> {
    const workerId = actor(principal);
    if (!uuid.test(offerId) || !['ACCEPT', 'DECLINE'].includes(action)) throw new BadRequestException('Invalid offer decision');
    revision(expectedRevision);
    let changed = false;
    const pinned = Object.freeze({ ...principal });
    const check = (phase: 'MUTATION' | 'DISCLOSURE') => offerAuthorization(this.mutationAuthority, { principal: pinned, operation: action === 'ACCEPT' ? 'ACCEPT_OFFER' : 'DECLINE_OFFER', resourceId: offerId.toLowerCase(), expectedRevision, phase });
    check('DISCLOSURE');
    return this.transaction(async client => {
      const ref = (await client.query<{ job_id: string; application_id: string }>(
        'SELECT job_id, application_id FROM marketplace_offer WHERE id = $1 AND worker_id = $2',
        [offerId, workerId],
      )).rows[0];
      if (!ref) throw new NotFoundException('Offer unavailable');
      const job = (await client.query(
        'SELECT state, revision, capacity FROM marketplace_job WHERE id = $1 FOR UPDATE', [ref.job_id],
      )).rows[0];
      const application = (await client.query(
        'SELECT state, revision FROM marketplace_application WHERE id = $1 FOR UPDATE', [ref.application_id],
      )).rows[0];
      const offer = (await client.query<Offer>(
        `SELECT ${columns} FROM marketplace_offer WHERE id = $1 FOR UPDATE`, [offerId],
      )).rows[0];
      if (!offer) throw new NotFoundException('Offer unavailable');
      check('DISCLOSURE');
      const target = action === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED';
      if (offer.state === target && offer.revision === expectedRevision + 1) return offer;
      if (offer.state !== 'PENDING' || offer.revision !== expectedRevision) throw new ConflictException('Offer changed');
      if (action === 'ACCEPT') {
        if (!job || !application || job.state !== 'OPEN' ||
            job.revision !== offer.jobRevision || application.revision !== offer.applicationRevision ||
            !['SUBMITTED', 'SHORTLISTED'].includes(application.state)) throw new ConflictException('Job or application changed');
        const count = (await client.query(
          "SELECT count(*)::int AS n FROM marketplace_offer WHERE job_id = $1 AND state = 'ACCEPTED'",
          [offer.jobId],
        )).rows[0].n;
        if (count >= job.capacity) throw new ConflictException('Job capacity filled');
      }
      check('MUTATION'); changed = true;
      const updated = (await client.query<Offer>(
        `UPDATE marketplace_offer SET state = $2, revision = revision + 1,
         accepted_at = CASE WHEN $2 = 'ACCEPTED' THEN clock_timestamp() ELSE NULL END
         WHERE id = $1 AND expires_at > clock_timestamp() RETURNING ${columns}`,
        [offerId, target],
      )).rows[0];
      if (!updated) throw new ConflictException('Offer expired');
      if (action === 'ACCEPT') {
        check('MUTATION');
        await client.query(
          "UPDATE marketplace_application SET state = 'ACCEPTED', revision = revision + 1 WHERE id = $1",
          [offer.applicationId],
        );
        check('MUTATION');
        await client.query(
          'INSERT INTO marketplace_contract_handoff (offer_id, payload) VALUES ($1, $2::jsonb)',
          [offerId, JSON.stringify(updated)],
        );
      }
      return updated;
    }, () => check('DISCLOSURE'), () => { if (changed) check('MUTATION'); });
  }

  async read(principal: MarketplacePrincipal, offerId: string) {
    const accountId = actor(principal);
    if (typeof offerId !== 'string' || !uuid.test(offerId)) throw new BadRequestException('Invalid offer');
    let rows: Offer[];
    try {
      ({ rows } = await this.pool.query<Offer>(
        `SELECT ${columns} FROM marketplace_offer WHERE id = $1::uuid AND (publisher_id = $2::uuid OR worker_id = $2::uuid)`,
        [offerId.toLowerCase(), accountId],
      ));
    } catch {
      throw new ServiceUnavailableException({ code: 'MARKETPLACE_UNAVAILABLE', message: 'Offer lookup is unavailable.' });
    }
    const offer = rows[0];
    if (!offer) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer is unavailable.' });
    return { ...offer, expired: offer.state === 'PENDING' && Date.now() >= offer.expiresAt.getTime() };
  }

  // Trusted Contract source adapter only. The host must authorize service callers.
  async acceptedOffer(offerId: string) {
    if (!uuid.test(offerId)) throw new BadRequestException('Invalid offer');
    const row = (await this.pool.query<{ payload: Offer }>(
      'SELECT payload FROM marketplace_contract_handoff WHERE offer_id = $1', [offerId],
    )).rows[0];
    if (!row) throw new NotFoundException('Accepted offer unavailable');
    return row.payload;
  }
}
