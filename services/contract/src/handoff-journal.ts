import { createHash } from 'node:crypto';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Pool } from 'pg';
import { Contracts, type AcceptedOfferSource } from './contracts';
import {
  handoffBinding,
  type HandoffBinding,
  type HttpAdmission,
} from './cross-service-wire';
export class DeniedAcceptedOfferSource implements AcceptedOfferSource {
  async resolveAcceptedOffer(): Promise<never> {
    throw new ServiceUnavailableException({
      code: 'SNAPSHOT_AUTHORITY_UNAVAILABLE',
    });
  }
}
export class HandoffJournal {
  constructor(
    private readonly pool: Pool,
    private readonly source: AcceptedOfferSource = new DeniedAcceptedOfferSource(),
  ) {}
  private async prior(ctx: HttpAdmission, key: string) {
    ctx.check('DISCLOSURE');
    const row = (
      await this.pool.query(
        'SELECT binding,snapshot FROM contract_handoff_request WHERE caller_issuer=$1 AND request_key=$2 AND caller_subject=$3 AND caller_audience=$4',
        [ctx.issuer, key, ctx.subject, ctx.audience],
      )
    ).rows[0];
    ctx.check('DISCLOSURE');
    return row;
  }
  private same(a: unknown, b: HandoffBinding) {
    const x = handoffBinding(a);
    if (
      x.offerId !== b.offerId ||
      x.offerRevision !== b.offerRevision ||
      x.contractRevision !== b.contractRevision
    )
      throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
  }
  private service(
    ctx: HttpAdmission,
    expected?: { digest: string; revision: number },
  ) {
    return new Contracts(
      this.pool,
      this.source,
      {
        async requireOperation(_proof, operation, id) {
          if (operation !== 'RECORD_ACCEPTANCE' || id !== ctx.resource)
            throw new ServiceUnavailableException({
              code: 'CONTRACT_AUTHORITY_UNAVAILABLE',
            });
          ctx.check('ADMIT');
        },
      },
      {
        assertCurrent(c) {
          if (
            c.offerId !== ctx.resource ||
            (expected &&
              (c.snapshotDigest !== expected.digest ||
                c.offerRevision !== expected.revision))
          )
            throw new ConflictException();
          ctx.check(c.phase);
        },
      },
    );
  }
  private async result(
    ctx: HttpAdmission,
    key: string,
    row: { binding: unknown; snapshot: unknown },
  ) {
    const binding = handoffBinding(row.binding);
    ctx.check('DISCLOSURE');
    const result = (
      await this.pool.query(
        'SELECT id,assignment_id FROM accepted_contract WHERE source_offer_id=$1 AND payload=$2::jsonb',
        [binding.offerId, JSON.stringify(row.snapshot)],
      )
    ).rows[0];
    ctx.check('DISCLOSURE');
    if (!result) return { status: 'UNKNOWN', requestKey: key };
    if (binding.contractRevision !== 1)
      throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
    return {
      status: 'RECORDED',
      requestKey: key,
      ...binding,
      contractId: result.id,
      assignmentId: result.assignment_id,
    };
  }
  async lookup(ctx: HttpAdmission, key: string) {
    const row = await this.prior(ctx, key);
    return row
      ? this.result(ctx, key, row)
      : { status: 'UNKNOWN', requestKey: key };
  }
  async submit(ctx: HttpAdmission, key: string, input: unknown) {
    const binding = handoffBinding(input);
    if (binding.offerId !== ctx.resource)
      throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
    const existing = await this.prior(ctx, key);
    if (existing) {
      this.same(existing.binding, binding);
      const result = await this.result(ctx, key, existing);
      if (result.status === 'RECORDED') return result;
    }
    // Independent authoritative owner resolution before any database lock.
    const prepared = await this.service(ctx).prepareAcceptedOffer(
      ctx,
      binding.offerId,
    );
    const service = this.service(ctx, {
      digest: createHash('sha256')
        .update(prepared.payload, 'utf8')
        .digest('hex'),
      revision: prepared.offerRevision,
    });
    if (
      prepared.offerRevision !== binding.offerRevision ||
      binding.contractRevision !== 1
    )
      throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
    const client = await this.pool.connect();
    let committed = false,
      discard = false;
    try {
      await client.query('BEGIN');
      await client.query(
        "SET LOCAL lock_timeout='250ms'; SET LOCAL statement_timeout='1500ms'",
      );
      const prior = (
        await client.query(
          'SELECT binding,snapshot FROM contract_handoff_request WHERE caller_issuer=$1 AND request_key=$2 AND caller_subject=$3 AND caller_audience=$4',
          [ctx.issuer, key, ctx.subject, ctx.audience],
        )
      ).rows[0];
      if (prior) {
        this.same(prior.binding, binding);
        if (
          JSON.stringify(prior.snapshot) !==
          JSON.stringify(JSON.parse(prepared.payload))
        ) {
          const same = (
            await client.query('SELECT $1::jsonb=$2::jsonb same', [
              JSON.stringify(prior.snapshot),
              prepared.payload,
            ])
          ).rows[0].same;
          if (!same)
            throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
        }
      } else {
        const control = (
          await client.query(
            'SELECT enabled,retained_limit FROM contract_http_control WHERE id=true FOR UPDATE',
          )
        ).rows[0];
        ctx.check('MUTATION');
        const raced = (
          await client.query(
            'SELECT binding,snapshot=$3::jsonb same FROM contract_handoff_request WHERE caller_issuer=$1 AND request_key=$2 AND caller_subject=$4 AND caller_audience=$5',
            [ctx.issuer, key, prepared.payload, ctx.subject, ctx.audience],
          )
        ).rows[0];
        if (raced) {
          this.same(raced.binding, binding);
          if (!raced.same)
            throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
        } else {
          if (!control?.enabled || !control.retained_limit)
            throw new ServiceUnavailableException({
              code: 'HANDOFF_ADMISSION_DISABLED',
            });
          if (
            (
              await client.query(
                'SELECT count(*)::int n FROM contract_handoff_request',
              )
            ).rows[0].n >= control.retained_limit
          )
            throw new ServiceUnavailableException({
              code: 'HANDOFF_CAPACITY_UNAVAILABLE',
            });
          await client.query(
            'INSERT INTO contract_handoff_request(caller_issuer,request_key,action,binding,snapshot,caller_subject,caller_audience) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7) ON CONFLICT DO NOTHING',
            [
              ctx.issuer,
              key,
              'ACCEPTED_OFFER_HANDOFF',
              JSON.stringify(binding),
              prepared.payload,
              ctx.subject,
              ctx.audience,
            ],
          );
          const saved = (
            await client.query(
              'SELECT binding,snapshot=$3::jsonb same FROM contract_handoff_request WHERE caller_issuer=$1 AND request_key=$2 AND caller_subject=$4 AND caller_audience=$5',
              [ctx.issuer, key, prepared.payload, ctx.subject, ctx.audience],
            )
          ).rows[0];
          if (!saved)
            throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
          this.same(saved.binding, binding);
          if (!saved.same)
            throw new ConflictException({ code: 'HANDOFF_BINDING_CONFLICT' });
        }
      }
      ctx.check('MUTATION');
      await client.query('COMMIT');
      committed = true;
    } catch (e) {
      if (!committed)
        await client.query('ROLLBACK').catch(() => {
          discard = true;
        });
      throw e;
    } finally {
      client.release(discard);
    }
    // Separate confirmed reservation and guarded Contract transaction; no network under locks.
    // If the latter ACK is lost, lookup joins the original journal to immutable owner state.
    await service.recordAcceptedOffer(ctx, binding.offerId);
    const saved = await this.prior(ctx, key);
    return this.result(ctx, key, saved);
  }
}
