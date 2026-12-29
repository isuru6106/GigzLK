import 'reflect-metadata';
import { metadataFields, metadataVersion, requireJobMetadataReady, validateJobMetadata, type JobMetadata } from './job-metadata';
import {bindJobCatalogue,unavailable as catalogueUnavailable,type JobCatalogueContract} from './job-catalogue-validation';
import type { ListingCloseAttachment } from './listing-close-attachment';
import { rethrowEventStorageError } from './domain-outbox';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

// Supplied by a trusted authentication boundary, never deserialized from a command body.
export type MarketplacePrincipal = Readonly<{
  accountId: string;
  audience: 'MARKETPLACE';
}>;

interface PublishedJob {
  id: string;
  publisherId: string;
  title: string;
  description: string;
  budgetMinor: number;
  publishedAt: Date;
  state: 'OPEN' | 'CLOSED';
  revision: number;
}

interface SubmittedApplication {
  id: string;
  jobId: string;
  applicantId: string;
  message: string;
  submittedAt: Date;
  state: 'SUBMITTED' | 'SHORTLISTED' | 'REJECTED' | 'WITHDRAWN' | 'ACCEPTED';
  revision: number;
  jobRevision: number;
}

export type JobSearchFilters = Readonly<{
  q?: string;
  minBudgetMinor?: number;
  maxBudgetMinor?: number;
  category?: string;
  location?: string;
  shiftType?: string;
  sort?: 'id_asc' | 'id_desc' | 'pay_asc' | 'pay_desc' | 'newest' | 'oldest';
}>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const jobColumns = `id, publisher_id AS "publisherId", title, description,
  budget_minor AS "budgetMinor", published_at AS "publishedAt", state, revision`;
const applicationColumns = `id, job_id AS "jobId", applicant_id AS "applicantId",
  message, submitted_at AS "submittedAt", state, revision, job_revision AS "jobRevision"`;

function accountId(principal: MarketplacePrincipal): string {
  if (principal?.audience !== 'MARKETPLACE' || typeof principal.accountId !== 'string' ||
      !uuidPattern.test(principal.accountId)) {
    throw new UnauthorizedException('Marketplace principal required');
  }
  return principal.accountId.toLowerCase();
}

function requiredText(value: unknown, maxLength: number, name: string): string {
  if (typeof value !== 'string' || value.length > maxLength ||
      value.includes('\0') || !value.isWellFormed()) {
    throw new BadRequestException(`Invalid ${name}`);
  }
  const normalized = value.trim();
  if (!normalized) throw new BadRequestException(`Invalid ${name}`);
  return normalized;
}

export class JobPublication {
  private readonly validateCatalogue: ReturnType<typeof bindJobCatalogue>;
  constructor(private readonly pool: Pool, private readonly catalogue?:JobCatalogueContract) { this.validateCatalogue=bindJobCatalogue(catalogue); }

  async listOwned(principal: MarketplacePrincipal, limit = 20, after?: string) {
    const publisherId = accountId(principal);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (after !== undefined && (typeof after !== 'string' || !uuidPattern.test(after)))) {
      throw new BadRequestException('Invalid pagination');
    }
    try {
      const result = await this.pool.query<PublishedJob>(
        `SELECT ${jobColumns} FROM marketplace_job WHERE publisher_id = $1::uuid
         AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3`,
        [publisherId, after ?? null, limit + 1],
      );
      const items = result.rows.slice(0, limit);
      return { items, nextCursor: result.rows.length > limit ? items.at(-1)!.id : null };
    } catch {
      throw new ServiceUnavailableException({
        code: 'MARKETPLACE_UNAVAILABLE', message: 'Owned jobs are unavailable',
      });
    }
  }

  async read(principal: MarketplacePrincipal, jobId: string): Promise<PublishedJob> {
    accountId(principal);
    if (typeof jobId !== 'string' || !uuidPattern.test(jobId)) {
      throw new BadRequestException('Invalid job ID');
    }
    let rows: PublishedJob[];
    try {
      ({ rows } = await this.pool.query<PublishedJob>(
        `SELECT ${jobColumns} FROM marketplace_job WHERE id = $1::uuid AND state = 'OPEN'`,
        [jobId.toLowerCase()],
      ));
    } catch {
      throw new ServiceUnavailableException({
        code: 'MARKETPLACE_UNAVAILABLE', message: 'Job lookup is unavailable',
      });
    }
    // Closed, draft and missing identities are undiscoverable through this read.
    if (!rows[0]) throw new NotFoundException('Job unavailable');
    return rows[0];
  }

  async list(principal: MarketplacePrincipal, limit = 20, after?: string, filters: JobSearchFilters = {}) {
    accountId(principal);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (after !== undefined && !uuidPattern.test(after))) {
      throw new BadRequestException('Invalid pagination');
    }
    if (!filters || typeof filters !== 'object' || Array.isArray(filters) ||
        Object.keys(filters).some(key => !['q', 'minBudgetMinor', 'maxBudgetMinor', 'category', 'location', 'shiftType', 'sort'].includes(key))) {
      throw new BadRequestException('Invalid job filters');
    }
    filters = Object.freeze({ ...filters });
    const q = filters.q === undefined ? undefined : requiredText(filters.q, 120, 'search query');
    const { minBudgetMinor, maxBudgetMinor } = filters;
    for (const budget of [minBudgetMinor, maxBudgetMinor]) {
      if (budget !== undefined && (!Number.isInteger(budget) || budget < 1 || budget > 2_147_483_647)) {
        throw new BadRequestException('Invalid budget filter');
      }
    }
    if (minBudgetMinor !== undefined && maxBudgetMinor !== undefined && minBudgetMinor > maxBudgetMinor) {
      throw new BadRequestException('Invalid budget range');
    }
    if(filters.sort !== undefined && typeof filters.sort !== 'string') throw new BadRequestException('Invalid job sort');
    const sort=filters.sort ?? 'id_asc';
    const sorts={id_asc:['id','ASC','>'],id_desc:['id','DESC','<'],pay_asc:['budget_minor','ASC','>'],
      pay_desc:['budget_minor','DESC','<'],newest:['published_at','DESC','<'],oldest:['published_at','ASC','>']} as const;
    if(!Object.hasOwn(sorts,sort)) throw new BadRequestException('Invalid job sort');
    for(const key of ['category','location','shiftType'] as const){
      if(filters[key] !== undefined) {
        if(!this.validateCatalogue)throw catalogueUnavailable();
        this.validateCatalogue(key,filters[key]);
      }
    }
    const requested = metadataFields.filter(field => filters[field] !== undefined);
    await requireJobMetadataReady(this.pool, requested);
    const [column,direction,comparison]=sorts[sort];
    const cursor=column==='id' ? `id ${comparison} $1::uuid` :
      `(${column},id) ${comparison} (SELECT ${column},id FROM marketplace_job WHERE id=$1::uuid AND state='OPEN')`;
    // An explicit escape character makes %, _ and ! literal user input.
    const pattern = q === undefined ? null : '%' + q.replace(/[!%_]/g, '!$&') + '%';
    let result;
    try {
      result = await this.pool.query<PublishedJob>(
        `SELECT ${jobColumns} FROM marketplace_job
         WHERE state = 'OPEN' AND ($1::uuid IS NULL OR ${cursor})
           AND ($3::text IS NULL OR title ILIKE $3 ESCAPE '!' OR description ILIKE $3 ESCAPE '!')
           AND ($4::integer IS NULL OR budget_minor >= $4)
           AND ($5::integer IS NULL OR budget_minor <= $5)
           ${requested.length ? `AND metadata_version='GIGZLK_JOB_FILTERS_V1'
             AND ($6::text IS NULL OR category=$6) AND ($7::text IS NULL OR location=$7)
             AND ($8::text IS NULL OR shift_type=$8)` : ''}
         ORDER BY ${column} ${direction}${column==='id'?'':`, id ${direction}`} LIMIT $2`,
        [after ?? null, limit + 1, pattern, minBudgetMinor ?? null, maxBudgetMinor ?? null,
          ...(requested.length ? [filters.category ?? null, filters.location ?? null, filters.shiftType ?? null] : [])],
      );
    } catch {
      if (requested.length) throw catalogueUnavailable();
      throw new ServiceUnavailableException({ code: 'MARKETPLACE_UNAVAILABLE' });
    }
    // Final point-in-time readiness check withholds data if disabled during IO.
    await requireJobMetadataReady(this.pool, requested);
    const items = result.rows.slice(0, limit);
    return {
      items,
      nextCursor: result.rows.length > limit ? items.at(-1)!.id : null,
    };
  }

  async setMetadata(
    principal: MarketplacePrincipal, jobId: string, expectedRevision: number,
    input: JobMetadata, requireCurrent: () => Promise<void>,
  ) {
    const publisherId = accountId(principal);
    if (typeof jobId !== 'string' || !uuidPattern.test(jobId) || !Number.isInteger(expectedRevision) ||
        expectedRevision < 1 || expectedRevision >= 2_147_483_647) {
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    }
    const value = validateJobMetadata(this.catalogue, input);
    if (typeof requireCurrent !== 'function') throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
    // Capture request-local authority once. A late read-only authority result
    // cannot resume a transaction that already failed its bounded check.
    const authorize = requireCurrent;
    const check = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.resolve().then(authorize),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' })), 2000);
          }),
        ]);
      } catch (error) {
        if (error instanceof HttpException && [401, 403, 503].includes(error.getStatus())) throw error;
        throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      } finally { if (timer) clearTimeout(timer); }
    };
    await check();
    const client = await this.pool.connect().catch(() => { throw catalogueUnavailable(); });
    let submitted = false, settled = false;
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL statement_timeout='2000ms'");
      await client.query("SET LOCAL lock_timeout='2000ms'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout='5000ms'");
      const locked = await client.query(
        `SELECT id FROM marketplace_job
         WHERE id=$1::uuid AND publisher_id=$2::uuid AND state='OPEN' AND revision=$3
         FOR UPDATE /* metadata_write_lock */`, [jobId.toLowerCase(), publisherId, expectedRevision],
      );
      // Ingress authority may have been revoked during either pool or row waits.
      await check();
      if (!locked.rows[0]) throw new ConflictException('Job unavailable or revision changed');
      const row = (await client.query<{ jobId: string; revision: number }>(
        `UPDATE marketplace_job SET metadata_version=$4,category=$5,location=$6,shift_type=$7,revision=revision+1
         WHERE id=$1::uuid AND publisher_id=$2::uuid AND state='OPEN' AND revision=$3
         RETURNING id AS "jobId",revision`,
        [jobId.toLowerCase(), publisherId, expectedRevision, metadataVersion, value.category, value.location, value.shiftType],
      )).rows[0];
      if (!row) throw new ConflictException('Job unavailable or revision changed');
      await check(); // Last awaited authority check, immediately before COMMIT submission.
      submitted = true;
      const ack = await client.query('COMMIT');
      if (ack.command !== 'COMMIT') throw catalogueUnavailable();
      settled = true;
      await check(); // Revoked disclosure cannot undo a confirmed mutation.
      return { ...row, catalogueVersion: metadataVersion, ...value };
    } catch (error) {
      if (!submitted) {
        try { settled = (await client.query('ROLLBACK')).command === 'ROLLBACK'; }
        catch { /* Unconfirmed rollback discards this connection; no automatic retry. */ }
      }
      if (error instanceof HttpException) throw error;
      throw catalogueUnavailable();
    } finally { client.release(!settled); }
  }

  async update(
    principal: MarketplacePrincipal, jobId: string,
    input: { expectedRevision: number; title: string; description: string; budgetMinor: number },
  ) {
    const publisherId = accountId(principal);
    if (!uuidPattern.test(jobId) || !input ||
        !Number.isInteger(input.expectedRevision) || input.expectedRevision < 1 ||
        input.expectedRevision >= 2_147_483_647 ||
        !Number.isInteger(input.budgetMinor) || input.budgetMinor < 1 ||
        input.budgetMinor > 2_147_483_647) throw new BadRequestException('Invalid job update');
    const title = requiredText(input.title, 120, 'title');
    const description = requiredText(input.description, 4000, 'description');
    const result = await this.pool.query<PublishedJob>(
      `UPDATE marketplace_job SET title = $3, description = $4, budget_minor = $5,
       revision = revision + 1
       WHERE id = $1 AND publisher_id = $2 AND revision = $6 AND state = 'OPEN'
       RETURNING ${jobColumns}`,
      [jobId, publisherId, title, description, input.budgetMinor, input.expectedRevision],
    );
    if (!result.rows[0]) throw new ConflictException('Job unavailable or revision changed');
    return result.rows[0];
  }

  async close(principal: MarketplacePrincipal, jobId: string, expectedRevision: number, attachment?: ListingCloseAttachment) {
    const publisherId = accountId(principal);
    if (!uuidPattern.test(jobId) || !Number.isInteger(expectedRevision) ||
        expectedRevision < 1 || expectedRevision >= 2_147_483_647) {
      throw new BadRequestException('Invalid closure request');
    }
    if (attachment) return this.closeAttached(principal, jobId, expectedRevision, attachment);
    const result = await this.pool.query<PublishedJob>(
      `UPDATE marketplace_job SET state = 'CLOSED', revision = revision + 1
       WHERE id = $1 AND publisher_id = $2 AND revision = $3 AND state = 'OPEN'
       RETURNING ${jobColumns}`,
      [jobId, publisherId, expectedRevision],
    );
    if (!result.rows[0]) throw new ConflictException('Job unavailable or revision changed');
    return result.rows[0];
  }

  private async closeAttached(principal: MarketplacePrincipal, jobId: string, revision: number, attachment: ListingCloseAttachment): Promise<PublishedJob> {
    const assertCurrent = attachment.assertCurrent.bind(attachment), remaining = attachment.remainingMs.bind(attachment), write = attachment.writeReceipt.bind(attachment);
    const initial = performance.now(), initialBudget = remaining();
    if (!Number.isFinite(initialBudget) || initialBudget < 1) throw new ServiceUnavailableException();
    const check = () => {
      const result: unknown = assertCurrent();
      if (result !== undefined) { if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {}); throw new ServiceUnavailableException(); }
      const n = remaining();
      const left = Math.floor(Math.min(n, Math.min(1500, initialBudget) - (performance.now() - initial)));
      if (!Number.isFinite(n) || left < 1) throw new ServiceUnavailableException();
      return left;
    };
    const acquireMs = check(); let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const acquiring = this.pool.connect();
    void acquiring.then(c => { if (expired) c.release(true); }, () => {});
    const client = await Promise.race([acquiring, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { expired = true; reject(new ServiceUnavailableException()); }, acquireMs); })]).finally(() => clearTimeout(timer));
    let submitted = false, settled = false;
    try {
      const raw = <R extends import('pg').QueryResultRow = import('pg').QueryResultRow>(text: string, values: unknown[] = [], left = check()) => {
        const config: import('pg').QueryConfig<unknown[]> & { query_timeout: number } = { text, values, query_timeout: left };
        return client.query<R>(config);
      };
      check(); await raw('BEGIN');
      const query = async <R extends import('pg').QueryResultRow = import('pg').QueryResultRow>(text: string, values: unknown[] = []) => {
        const left = check();
        await raw("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$2,true)", [String(Math.min(750, left)), String(Math.min(250, left))], left);
        const result = await raw<R>(text, values, check()); check(); return result;
      };
      // Same existing publisher/revision/state conditions, now with atomic receipt.
      const result = await query<PublishedJob>(`UPDATE marketplace_job SET state='CLOSED',revision=revision+1
        WHERE id=$1 AND publisher_id=$2 AND revision=$3 AND state='OPEN' RETURNING ${jobColumns}`, [jobId, accountId(principal), revision]);
      if (!result.rows[0]) throw new ConflictException('Job unavailable or revision changed');
      await write(query);
      const left = check(); submitted = true;
      const ack = await raw('COMMIT', [], left);
      if (ack.command !== 'COMMIT') throw new ServiceUnavailableException();
      settled = true; check(); return result.rows[0];
    } catch (error) {
      if (!submitted) { try { settled = (await client.query('ROLLBACK')).command === 'ROLLBACK'; } catch { /* Unknown rollback retains the external guard. */ } }
      throw error;
    } finally { client.release(!settled); }
  }


  async publish(
    principal: MarketplacePrincipal,
    command: { requestId: string; title: string; description: string; budgetMinor: number },
  ): Promise<PublishedJob> {
    const publisherId = accountId(principal);
    if (!command || typeof command.requestId !== 'string' || !uuidPattern.test(command.requestId)) {
      throw new BadRequestException('Invalid publication request ID');
    }
    const { requestId, budgetMinor } = command;
    const title = requiredText(command.title, 120, 'title');
    const description = requiredText(command.description, 4000, 'description');
    if (!Number.isInteger(budgetMinor) || budgetMinor < 1 || budgetMinor > 2_147_483_647) {
      throw new BadRequestException('Invalid budget in minor units');
    }

    const inserted = await this.pool.query<PublishedJob>(
      `INSERT INTO marketplace_job (id, publisher_id, request_id, title, description, budget_minor, original_title, original_description, original_budget_minor)
       VALUES ($1, $2, $3, $4, $5, $6, $4, $5, $6)
       ON CONFLICT (publisher_id, request_id) DO NOTHING RETURNING ${jobColumns}`,
      [randomUUID(), publisherId, requestId, title, description, budgetMinor],
    ).catch(rethrowEventStorageError);
    if (inserted.rows[0]) return inserted.rows[0];

    const { rows: [stored] } = await this.pool.query<PublishedJob & { originalTitle: string; originalDescription: string; originalBudget: number }>(
      `SELECT ${jobColumns}, original_title AS "originalTitle", original_description AS "originalDescription", original_budget_minor AS "originalBudget" FROM marketplace_job WHERE publisher_id = $1 AND request_id = $2`,
      [publisherId, requestId],
    );
    if (!stored || stored.originalTitle !== title || stored.originalDescription !== description ||
        stored.originalBudget !== budgetMinor) {
      throw new ConflictException('Publication request already used');
    }
    const { originalTitle, originalDescription, originalBudget, ...job } = stored;
    return job;
  }
}

export class ApplicationSubmission {
  constructor(private readonly pool: Pool) {}

  async submit(
    principal: MarketplacePrincipal,
    command: { jobId: string; message: string },
  ): Promise<SubmittedApplication> {
    const applicantId = accountId(principal);
    if (!command || typeof command.jobId !== 'string' || !uuidPattern.test(command.jobId)) {
      throw new BadRequestException('Invalid job ID');
    }
    const { jobId } = command;
    const message = requiredText(command.message, 2000, 'application message');

    const client = await this.pool.connect();
    let discardClient = false;
    try {
      await client.query('BEGIN');
      const job = await client.query<{ publisher_id: string; state: string; revision: number }>(
        'SELECT publisher_id, state, revision FROM marketplace_job WHERE id = $1 FOR SHARE',
        [jobId],
      );
      if (!job.rows[0]) throw new NotFoundException('Published job not found');
      if (job.rows[0].publisher_id === applicantId) {
        throw new ForbiddenException('Publishers cannot apply to their own job');
      }

      const previous = await client.query<SubmittedApplication>(
        `SELECT ${applicationColumns} FROM marketplace_application WHERE job_id = $1 AND applicant_id = $2`,
        [jobId, applicantId],
      );
      if (previous.rows[0]) {
        if (previous.rows[0].message !== message) throw new ConflictException('An application already exists for this job');
        await client.query('COMMIT');
        return previous.rows[0];
      }
      if (job.rows[0].state !== 'OPEN') throw new ConflictException('Job is closed');

      const inserted = await client.query<SubmittedApplication>(
        `INSERT INTO marketplace_application (id, job_id, applicant_id, message, job_revision)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (job_id, applicant_id)
         DO NOTHING RETURNING ${applicationColumns}`,
        [randomUUID(), jobId, applicantId, message, job.rows[0].revision],
      );
      let application = inserted.rows[0];
      if (!application) {
        const existing = await client.query<SubmittedApplication>(
          `SELECT ${applicationColumns} FROM marketplace_application WHERE job_id = $1 AND applicant_id = $2`,
          [jobId, applicantId],
        );
        application = existing.rows[0];
        if (!application || application.message !== message) {
          throw new ConflictException('An application already exists for this job');
        }
      }
      await client.query('COMMIT');
      return application;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discardClient = true;
      }
      rethrowEventStorageError(error);
    } finally {
      client.release(discardClient);
    }
  }
}

export class ApplicationManagement {
  constructor(private readonly pool: Pool) {}

  async read(principal: MarketplacePrincipal, applicationId: string): Promise<SubmittedApplication> {
    const participantId = accountId(principal);
    if (typeof applicationId !== 'string' || !uuidPattern.test(applicationId)) {
      throw new BadRequestException('Invalid application ID');
    }
    let rows: SubmittedApplication[];
    try {
      ({ rows } = await this.pool.query<SubmittedApplication>(
        `SELECT ${applicationColumns} FROM marketplace_application
         WHERE id = $1::uuid AND (applicant_id = $2::uuid OR EXISTS (
           SELECT 1 FROM marketplace_job j WHERE j.id = job_id AND j.publisher_id = $2::uuid
         ))`,
        [applicationId.toLowerCase(), participantId],
      ));
    } catch {
      throw new ServiceUnavailableException({ code: 'MARKETPLACE_UNAVAILABLE', message: 'Application lookup is unavailable.' });
    }
    if (!rows[0]) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application is unavailable.' });
    return rows[0];
  }

  async listOwn(principal: MarketplacePrincipal, limit = 20, after?: string) {
    const applicantId = accountId(principal);
    this.pagination(limit, after);
    let result;
    try { result = await this.pool.query<SubmittedApplication>(
      `SELECT ${applicationColumns} FROM marketplace_application
       WHERE applicant_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid)
       ORDER BY id LIMIT $3`,
      [applicantId, after ?? null, limit + 1],
    ); } catch {
      throw new ServiceUnavailableException({ code: 'MARKETPLACE_UNAVAILABLE', message: 'Application list is unavailable.' });
    }
    return this.page(result.rows, limit);
  }

  async listForJob(principal: MarketplacePrincipal, jobId: string, limit = 20, after?: string) {
    const publisherId = accountId(principal);
    this.pagination(limit, after);
    if (typeof jobId !== 'string' || !uuidPattern.test(jobId)) throw new BadRequestException('Invalid job ID');
    let result;
    try { result = await this.pool.query<{ [K in keyof SubmittedApplication]: SubmittedApplication[K] | null }>(
      // One statement/snapshot proves ownership independently of page contents.
      // An owned empty page has one null sentinel; foreign/missing jobs have none.
      `SELECT a.* FROM marketplace_job j LEFT JOIN LATERAL (
         SELECT ${applicationColumns} FROM marketplace_application
         WHERE job_id = j.id AND ($2::uuid IS NULL OR id > $2::uuid)
         ORDER BY id LIMIT $4
       ) a ON true
       WHERE j.id = $1::uuid AND j.publisher_id = $3::uuid
       ORDER BY a.id NULLS LAST`,
      [jobId, after ?? null, publisherId, limit + 1],
    ); } catch {
      throw new ServiceUnavailableException({ code: 'MARKETPLACE_UNAVAILABLE', message: 'Application list is unavailable.' });
    }
    if (!result.rows.length) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application is unavailable.' });
    return this.page(result.rows.filter((row): row is SubmittedApplication => row.id !== null), limit);
  }

  async transition(
    principal: MarketplacePrincipal, applicationId: string,
    expectedRevision: number, action: 'WITHDRAW' | 'SHORTLIST' | 'REJECT',
  ) {
    const actor = accountId(principal);
    if (!uuidPattern.test(applicationId) || !Number.isInteger(expectedRevision) ||
        expectedRevision < 1 || expectedRevision >= 2_147_483_647 ||
        !['WITHDRAW', 'SHORTLIST', 'REJECT'].includes(action)) {
      throw new BadRequestException('Invalid application transition');
    }
    const state = { WITHDRAW: 'WITHDRAWN', SHORTLIST: 'SHORTLISTED', REJECT: 'REJECTED' }[action];
    const result = await this.pool.query<SubmittedApplication>(
      `UPDATE marketplace_application SET state = $4, revision = revision + 1
       WHERE id = $1 AND revision = $2
       AND (state = 'SUBMITTED' OR (state = 'SHORTLISTED' AND $4 <> 'SHORTLISTED'))
       AND (
         ($5::boolean AND applicant_id = $3::uuid)
         OR (NOT $5::boolean AND EXISTS (
           SELECT 1 FROM marketplace_job j WHERE j.id = job_id AND j.publisher_id = $3::uuid
         ))
       )
       RETURNING ${applicationColumns}`,
      [applicationId, expectedRevision, actor, state, action === 'WITHDRAW'],
    );
    if (!result.rows[0]) throw new ConflictException('Application unavailable or revision changed');
    return result.rows[0];
  }

  private pagination(limit: number, after?: string) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (after !== undefined && (typeof after !== 'string' || !uuidPattern.test(after)))) throw new BadRequestException('Invalid pagination');
  }

  private page(rows: SubmittedApplication[], limit: number) {
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }
}
