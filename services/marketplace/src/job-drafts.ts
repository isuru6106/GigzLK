import { BadRequestException, ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { MarketplacePrincipal } from './marketplace';
import { rethrowEventStorageError } from './domain-outbox';

type Fields = { title: string; description: string; budgetMinor: number };
type Draft = Fields & { id: string; publisherId: string; state: 'DRAFT' | 'PUBLISHED';
  revision: number; jobId: string | null; publishedAt: Date | null; createdAt: Date; updatedAt: Date };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = `id, publisher_id AS "publisherId", title, description, budget_minor AS "budgetMinor",
  state, revision, job_id AS "jobId", published_at AS "publishedAt", created_at AS "createdAt", updated_at AS "updatedAt"`;
const jobColumns = `id, publisher_id AS "publisherId", title, description, budget_minor AS "budgetMinor",
  published_at AS "publishedAt", state, revision`;

function owner(principal: MarketplacePrincipal) {
  if (principal?.audience !== 'MARKETPLACE' || typeof principal.accountId !== 'string' || !uuid.test(principal.accountId)) {
    throw new UnauthorizedException('Verified Marketplace identity required');
  }
  return principal.accountId.toLowerCase();
}
function reference(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new BadRequestException('Invalid draft reference');
  return value.toLowerCase();
}
function revision(value: number) {
  if (!Number.isInteger(value) || value < 1 || value >= 2147483647) throw new BadRequestException('Invalid draft revision');
}
function fields(input: Fields): Fields {
  if (!input || typeof input !== 'object') throw new BadRequestException('Invalid draft');
  for (const [text, maximum] of [[input.title, 120], [input.description, 4000]] as const) {
    if (typeof text !== 'string' || !text.trim() || text.length > maximum || !text.isWellFormed() || text.includes('\0')) {
      throw new BadRequestException('Invalid draft text');
    }
  }
  if (!Number.isInteger(input.budgetMinor) || input.budgetMinor < 1 || input.budgetMinor > 2147483647) {
    throw new BadRequestException('Invalid draft budget');
  }
  return { title: input.title.trim(), description: input.description.trim(), budgetMinor: input.budgetMinor };
}

export class JobDrafts {
  constructor(private readonly pool: Pool) {}

  async create(principal: MarketplacePrincipal, input: Fields & { requestId: string }): Promise<Draft> {
    const publisher = owner(principal);
    const request = reference(input?.requestId);
    const value = fields(input);
    const snapshot = JSON.stringify(value);
    const inserted = await this.pool.query<Draft>(
      `INSERT INTO marketplace_job_draft (id, publisher_id, request_id, publication_request_id,
       creation_snapshot, title, description, budget_minor) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
       ON CONFLICT (publisher_id, request_id) DO NOTHING RETURNING ${columns}`,
      [randomUUID(), publisher, request, randomUUID(), snapshot, value.title, value.description, value.budgetMinor]);
    if (inserted.rows[0]) return inserted.rows[0];
    const previous = (await this.pool.query<Draft>(`SELECT ${columns} FROM marketplace_job_draft
      WHERE publisher_id = $1 AND request_id = $2 AND creation_snapshot = $3::jsonb`, [publisher, request, snapshot])).rows[0];
    if (!previous) throw new ConflictException('Draft creation request already used');
    return previous;
  }

  async list(principal: MarketplacePrincipal, limit = 20, after?: string) {
    const publisher = owner(principal);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException('Invalid draft pagination');
    const cursor = after === undefined ? null : reference(after);
    const rows = (await this.pool.query<Draft>(`SELECT ${columns} FROM marketplace_job_draft
      WHERE publisher_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid) ORDER BY id LIMIT $3`,
    [publisher, cursor, limit + 1])).rows;
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }

  async read(principal: MarketplacePrincipal, id: string): Promise<Draft> {
    const publisher = owner(principal);
    id = reference(id);
    const row = (await this.pool.query<Draft>(`SELECT ${columns} FROM marketplace_job_draft
      WHERE id = $1 AND publisher_id = $2`, [id, publisher])).rows[0];
    if (!row) throw new NotFoundException('Draft not found');
    return row;
  }

  async edit(principal: MarketplacePrincipal, id: string, expectedRevision: number, input: Fields): Promise<Draft> {
    const publisher = owner(principal);
    id = reference(id);
    revision(expectedRevision);
    const value = fields(input);
    const row = (await this.pool.query<Draft>(`UPDATE marketplace_job_draft
      SET title=$4, description=$5, budget_minor=$6, revision=revision+1, updated_at=clock_timestamp()
      WHERE id=$1 AND publisher_id=$2 AND revision=$3 AND state='DRAFT' RETURNING ${columns}`,
    [id, publisher, expectedRevision, value.title, value.description, value.budgetMinor])).rows[0];
    if (!row) throw new ConflictException('Draft unavailable or revision changed');
    return row;
  }

  async publish(principal: MarketplacePrincipal, id: string, expectedRevision: number) {
    const publisher = owner(principal);
    id = reference(id);
    revision(expectedRevision);
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const draft = (await client.query<Draft & { publicationRequestId: string; publishedFromRevision: number | null }>(
        `SELECT ${columns}, publication_request_id AS "publicationRequestId", published_from_revision AS "publishedFromRevision"
         FROM marketplace_job_draft WHERE id=$1 AND publisher_id=$2 FOR UPDATE`, [id, publisher])).rows[0];
      if (!draft) throw new ConflictException('Draft unavailable or revision changed');
      if (draft.state === 'PUBLISHED') {
        if (draft.publishedFromRevision !== expectedRevision || draft.jobId !== id) throw new ConflictException('Draft publication request differs');
        const job = (await client.query(`SELECT ${jobColumns} FROM marketplace_job WHERE id=$1 AND publisher_id=$2`, [id, publisher])).rows[0];
        if (!job) throw new ConflictException('Published job unavailable');
        await client.query('COMMIT');
        return job;
      }
      if (draft.revision !== expectedRevision) throw new ConflictException('Draft revision changed');
      const value = fields(draft);
      const job = (await client.query(`INSERT INTO marketplace_job (id, publisher_id, request_id,
        title, description, budget_minor, original_title, original_description, original_budget_minor)
        VALUES ($1,$2,$3,$4,$5,$6,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING ${jobColumns}`,
      [id, publisher, draft.publicationRequestId, value.title, value.description, value.budgetMinor])).rows[0];
      if (!job) throw new ConflictException('Draft publication identity unavailable');
      await client.query(`UPDATE marketplace_job_draft SET state='PUBLISHED', revision=revision+1,
        job_id=$1, published_from_revision=$2, published_at=$3, updated_at=clock_timestamp() WHERE id=$1`,
      [id, expectedRevision, job.publishedAt]);
      await client.query('COMMIT');
      return job;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      rethrowEventStorageError(error);
    } finally { client.release(discard); }
  }
}
