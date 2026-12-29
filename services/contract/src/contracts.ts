import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { checkAcceptance, type ContractAcceptanceAuthority } from './acceptance-authority';

export interface AcceptedOfferSource {
  resolveAcceptedOffer(offerId: string): Promise<unknown>;
}

export interface ContractServiceAuthority {
  requireDisclosure?(proof: unknown, assignmentId: string): void;
  requireOperation(proof: unknown, operation: 'RECORD_ACCEPTANCE' | 'READ_ASSIGNMENT', resourceId: string): Promise<void>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = `id AS "contractId", assignment_id AS "assignmentId", source_offer_id AS "offerId",
  publisher_id AS "publisherAccountId", worker_id AS "workerAccountId",
  'CONTRACT_ACCEPTED' AS state, 1 AS revision, 1 AS "acceptedContractRevision",
  payload AS terms`;

export function acceptedOfferSnapshot(value: unknown, offerId: string) {
  if (!value || typeof value !== 'object') throw new ConflictException('Accepted offer unavailable');
  const input = value as Record<string, unknown>;
  for (const field of ['id', 'jobId', 'applicationId', 'publisherId', 'workerId']) {
    if (typeof input[field] !== 'string' || !uuid.test(input[field])) throw new ConflictException('Invalid accepted offer');
  }
  if (input.id !== offerId || input.state !== 'ACCEPTED' ||
      input.publisherId === input.workerId || input.currency !== 'LKR' ||
      typeof input.grossMinor !== 'string' || !/^[1-9][0-9]{0,9}$/.test(input.grossMinor) ||
      BigInt(input.grossMinor) > 2147483647n ||
      typeof input.terms !== 'string' || !input.terms.trim() || input.terms.length > 4000 ||
      !input.terms.isWellFormed() || input.terms.includes('\0') ||
      typeof input.acceptedAt !== 'string' || !Number.isFinite(Date.parse(input.acceptedAt))) {
    throw new ConflictException('Invalid accepted offer');
  }
  for (const field of ['jobRevision', 'applicationRevision', 'revision']) {
    if (typeof input[field] !== 'number' || !Number.isSafeInteger(input[field]) ||
        (input[field] as number) < 1) throw new ConflictException('Invalid accepted revision');
  }
  return {
    offerId, jobId: input.jobId, applicationId: input.applicationId,
    publisherId: input.publisherId, workerId: input.workerId,
    jobRevision: input.jobRevision, applicationRevision: input.applicationRevision,
    offerRevision: input.revision, terms: input.terms, grossMinor: input.grossMinor,
    currency: 'LKR', acceptedAt: input.acceptedAt,
  };
}

export class Contracts {
  constructor(
    private readonly pool: Pool,
    private readonly source: AcceptedOfferSource,
    private readonly authority: ContractServiceAuthority,
    private readonly acceptanceAuthority?: ContractAcceptanceAuthority,
  ) {}

  async prepareAcceptedOffer(proof: unknown, offerId: string) {
    if (!uuid.test(offerId)) throw new BadRequestException('Invalid offer');
    offerId=offerId.toLowerCase();
    await this.authority.requireOperation(proof,'RECORD_ACCEPTANCE',offerId);
    const accepted=acceptedOfferSnapshot(await this.source.resolveAcceptedOffer(offerId),offerId);
    return Object.freeze({offerId,offerRevision:accepted.offerRevision as number,payload:JSON.stringify(accepted)});
  }
  async recordAcceptedOffer(proof: unknown, offerId: string) {
    if (!uuid.test(offerId)) throw new BadRequestException('Invalid offer');
    offerId = offerId.toLowerCase();
    await this.authority.requireOperation(proof, 'RECORD_ACCEPTANCE', offerId);
    // Resolve independently. Callers cannot supply parties, prices or acceptance state.
    const accepted = acceptedOfferSnapshot(await this.source.resolveAcceptedOffer(offerId), offerId);
    const payload = JSON.stringify(accepted);
    if (this.acceptanceAuthority) return this.recordGuarded(offerId, accepted.offerRevision as number, payload);
    const inserted = await this.pool.query(
      `INSERT INTO accepted_contract
       (id, assignment_id, source_offer_id, publisher_id, worker_id, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (source_offer_id) DO NOTHING RETURNING ${columns}`,
      [randomUUID(), randomUUID(), offerId, accepted.publisherId, accepted.workerId, payload],
    );
    if (inserted.rows[0]) return inserted.rows[0];
    const previous = (await this.pool.query(
      `SELECT ${columns} FROM accepted_contract WHERE source_offer_id = $1 AND payload = $2::jsonb`,
      [offerId, payload],
    )).rows[0];
    if (!previous) throw new ConflictException('Accepted terms differ from recorded contract');
    return previous;
  }

  private async recordGuarded(offerId: string, offerRevision: number, payload: string) {
    const supplied = this.acceptanceAuthority!;
    const authority = Object.freeze({assertCurrent:supplied.assertCurrent.bind(supplied)});
    const snapshotDigest = createHash('sha256').update(payload,'utf8').digest('hex');
    const check = (phase: 'MUTATION' | 'DISCLOSURE') => checkAcceptance(authority,{offerId,offerRevision,snapshotDigest,phase});
    check('DISCLOSURE');
    const client = await this.pool.connect();
    let committed = false, discard = false;
    try {
      await client.query('BEGIN');
      const prior = (await client.query('SELECT payload FROM accepted_contract WHERE source_offer_id=$1',[offerId])).rows[0];
      let result;
      if (!prior) {
        check('MUTATION');
        const accepted = JSON.parse(payload) as {publisherId:string;workerId:string};
        result = (await client.query(
          `INSERT INTO accepted_contract (id,assignment_id,source_offer_id,publisher_id,worker_id,payload)
           VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(source_offer_id) DO NOTHING RETURNING ${columns}`,
          [randomUUID(),randomUUID(),offerId,accepted.publisherId,accepted.workerId,payload],
        )).rows[0];
        // Unique-index waits may outlive admission. Never commit a newly written row on stale authority.
        if (result) check('MUTATION');
      }
      const wrote = Boolean(result);
      if (!result) result = (await client.query(
        `SELECT ${columns} FROM accepted_contract WHERE source_offer_id=$1 AND payload=$2::jsonb`,[offerId,payload],
      )).rows[0];
      check('DISCLOSURE');
      if (!result) throw new ConflictException('Accepted terms differ from recorded contract');
      if (wrote) check('MUTATION');
      await client.query('COMMIT'); committed = true;
      check('DISCLOSURE');
      return result;
    } catch(error) {
      if (!committed) { try { await client.query('ROLLBACK'); } catch { discard = true; } }
      throw error;
    } finally { client.release(discard); }
  }

  async assignment(proof: unknown, assignmentId: string) {
    if (!uuid.test(assignmentId)) throw new BadRequestException('Invalid assignment');
    assignmentId = assignmentId.toLowerCase();
    await this.authority.requireOperation(proof, 'READ_ASSIGNMENT', assignmentId);
    const row = (await this.pool.query(
      `SELECT ${columns} FROM accepted_contract WHERE assignment_id = $1`, [assignmentId],
    )).rows[0];
    this.authority.requireDisclosure?.(proof, assignmentId);
    if (!row) throw new NotFoundException('Assignment unavailable');
    return row;
  }
}
