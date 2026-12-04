import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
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
}

interface SubmittedApplication {
  id: string;
  jobId: string;
  applicantId: string;
  message: string;
  submittedAt: Date;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const jobColumns = `id, publisher_id AS "publisherId", title, description,
  budget_minor AS "budgetMinor", published_at AS "publishedAt"`;
const applicationColumns = `id, job_id AS "jobId", applicant_id AS "applicantId",
  message, submitted_at AS "submittedAt"`;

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
  constructor(private readonly pool: Pool) {}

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
      `INSERT INTO marketplace_job (id, publisher_id, request_id, title, description, budget_minor)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (publisher_id, request_id) DO NOTHING RETURNING ${jobColumns}`,
      [randomUUID(), publisherId, requestId, title, description, budgetMinor],
    );
    if (inserted.rows[0]) return inserted.rows[0];

    const { rows: [stored] } = await this.pool.query<PublishedJob>(
      `SELECT ${jobColumns} FROM marketplace_job WHERE publisher_id = $1 AND request_id = $2`,
      [publisherId, requestId],
    );
    if (!stored || stored.title !== title || stored.description !== description ||
        stored.budgetMinor !== budgetMinor) {
      throw new ConflictException('Publication request already used');
    }
    return stored;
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
      const job = await client.query<{ publisher_id: string }>(
        'SELECT publisher_id FROM marketplace_job WHERE id = $1 FOR SHARE',
        [jobId],
      );
      if (!job.rows[0]) throw new NotFoundException('Published job not found');
      if (job.rows[0].publisher_id === applicantId) {
        throw new ForbiddenException('Publishers cannot apply to their own job');
      }

      const inserted = await client.query<SubmittedApplication>(
        `INSERT INTO marketplace_application (id, job_id, applicant_id, message)
         VALUES ($1, $2, $3, $4) ON CONFLICT (job_id, applicant_id)
         DO NOTHING RETURNING ${applicationColumns}`,
        [randomUUID(), jobId, applicantId, message],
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
      throw error;
    } finally {
      client.release(discardClient);
    }
  }
}
