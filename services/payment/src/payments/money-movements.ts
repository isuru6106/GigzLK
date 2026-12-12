import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { Prisma, type MoneyMovement } from '../generated/prisma/client';
import { isPaymentTransactionConflict } from './payment-transaction-conflict';

export interface MovementPrincipal {
  readonly serviceId: string;
  readonly accountId: string;
}
export type MovementCommand = { operationId: string; amountMinor: string } & (
  { kind: 'REFUND'; paymentId: string } | { kind: 'WITHDRAWAL' }
);
export type MovementStage =
  'admission' | 'operation-lock' | 'resource-lock' | 'disclosure';

// No header/body supplies a trusted identity. Live inbound, action/resource policy,
// revocation coordination, payout provider and recovery custody remain separate gates.
@Injectable()
export class MoneyMovementAuthority {
  admit(_credential: string): Promise<MovementPrincipal> {
    void _credential;
    return Promise.reject(
      new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' }),
    );
  }
  check(
    _principal: MovementPrincipal,
    _stage: MovementStage,
    _resource: unknown,
  ): Promise<void> {
    void _principal;
    void _stage;
    void _resource;
    return Promise.reject(
      new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' }),
    );
  }
}

export interface MovementObservation {
  movementId: string;
  operationId: string;
  amountMinor: string;
  currency: 'LKR';
  providerReference: string;
  state: 'PROCESSING' | 'PAID' | 'FAILED';
  // FAILED must positively prove no transfer happened and none can happen later.
  finalNoTransfer?: true;
}
@Injectable()
export class MoneyMovementRecovery {
  // This is a verified provider lookup port, NEVER a caller-supplied status/body.
  observe(_movement: MoneyMovement): Promise<MovementObservation> {
    void _movement;
    return Promise.reject(
      new ServiceUnavailableException({ code: 'PAYMENT_UNAVAILABLE' }),
    );
  }
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function invalid(): never {
  throw new BadRequestException({ code: 'INVALID_REQUEST' });
}
function conflict(): never {
  throw new ConflictException({ code: 'PAYMENT_STATE_CONFLICT' });
}
export function movementView(m: MoneyMovement) {
  return {
    operationId: m.operationId,
    kind: m.kind,
    paymentId: m.paymentId,
    amountMinor: m.amountMinor.toString(),
    currency: m.currency,
    state: m.state,
    version: m.version,
    createdAt: m.createdAt.toISOString(),
  };
}

@Injectable()
export class MoneyMovementService {
  constructor(
    private readonly db: DatabaseService,
    private readonly authority: MoneyMovementAuthority,
    private readonly recovery: MoneyMovementRecovery,
  ) {}

  private async principal(credential: string) {
    const p = await this.authority.admit(credential);
    if (
      !p ||
      !uuid.test(p.accountId) ||
      typeof p.serviceId !== 'string' ||
      !/^[\x21-\x7e]{1,200}$/.test(p.serviceId)
    ) {
      throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
    }
    return Object.freeze({
      accountId: p.accountId.toLowerCase(),
      serviceId: p.serviceId,
    });
  }
  // Scope includes BOTH immutable admitted service and actor; never a token/session ID.
  private scope(p: MovementPrincipal) {
    return JSON.stringify([p.serviceId, p.accountId]);
  }
  private async transact<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(run, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 15000,
        });
      } catch (error) {
        if (attempt >= 2 || !isPaymentTransactionConflict(error)) throw error;
      }
    }
  }
  private async operationLock(
    tx: Prisma.TransactionClient,
    scope: string,
    id: string,
  ) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['movement', scope, id])},0))::text`;
  }
  private async workerLock(tx: Prisma.TransactionClient, worker: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['worker-balance', worker])},0))::text`;
  }
  private async available(
    tx: Prisma.TransactionClient,
    worker: string,
  ): Promise<bigint> {
    // Only released journals with durable authoritative worker binding contribute.
    // Legacy journals without that binding never acquire guessed ownership.
    const rows = await tx.$queryRaw<{ earned: bigint }[]>`
      SELECT COALESCE(SUM(j."netMinor"),0)::bigint AS earned FROM "ReleaseJournal" j
      JOIN "PaymentCompletionBinding" b ON b."paymentId"=j."paymentId"
      JOIN "Payment" p ON p."id"=j."paymentId"
      WHERE b."workerAccountId"=${worker}::uuid AND p."releasedAt" IS NOT NULL
      AND NOT p."holdActive" AND NOT EXISTS (SELECT 1 FROM "PaymentHold" h WHERE h."paymentId"=p."id" AND h."removedAt" IS NULL)`;
    const reserved = await tx.moneyMovement.aggregate({
      where: {
        kind: 'WITHDRAWAL',
        workerAccountId: worker,
        state: { not: 'FAILED' },
      },
      _sum: { amountMinor: true },
    });
    return rows[0].earned - (reserved._sum.amountMinor ?? 0n);
  }
  private async journal(
    tx: Prisma.TransactionClient,
    m: MoneyMovement,
    phase: 'RESERVE' | 'SETTLE' | 'RESTORE',
  ) {
    const source = m.kind === 'REFUND' ? 'PROTECTED_FUNDS' : 'WORKER_PAYABLE';
    const reserve =
      m.kind === 'REFUND' ? 'REFUND_RESERVED' : 'WITHDRAWAL_RESERVED';
    await tx.movementJournal.create({
      data: {
        movementId: m.id,
        phase,
        debitAccount: phase === 'RESERVE' ? source : reserve,
        creditAccount:
          phase === 'RESERVE'
            ? reserve
            : phase === 'SETTLE'
              ? 'PROVIDER_CLEARING'
              : source,
        debitMinor: m.amountMinor,
        creditMinor: m.amountMinor,
        currency: m.currency,
      },
    });
  }
  private async event(tx: Prisma.TransactionClient, m: MoneyMovement) {
    await tx.outboxEvent.create({
      data: {
        eventType: `${m.kind}_${m.state}`,
        producer: 'payment',
        aggregateId: m.id,
        aggregateVersion: m.version + 1,
        occurredAt: new Date(),
        correlationId: m.operationId,
        data: { ...movementView(m) },
      },
    });
  }
  async request(input: MovementCommand, credential: string) {
    const keys = input && Object.keys(input).sort().join();
    const expected =
      input?.kind === 'REFUND'
        ? ['kind', 'operationId', 'amountMinor', 'paymentId']
        : ['kind', 'operationId', 'amountMinor'];
    if (
      !input ||
      keys !== expected.sort().join() ||
      !['REFUND', 'WITHDRAWAL'].includes(input.kind) ||
      !uuid.test(input.operationId) ||
      typeof input.amountMinor !== 'string' ||
      !/^[1-9][0-9]{0,15}$/.test(input.amountMinor) ||
      BigInt(input.amountMinor) > BigInt(Number.MAX_SAFE_INTEGER) ||
      (input.kind === 'REFUND' && !uuid.test(input.paymentId))
    )
      invalid();
    const c = Object.freeze({
      ...input,
      operationId: input.operationId.toLowerCase(),
      ...(input.kind === 'REFUND'
        ? { paymentId: input.paymentId.toLowerCase() }
        : {}),
    }) as MovementCommand;
    const p = await this.principal(credential),
      scope = this.scope(p);
    if (scope.length > 200)
      throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
    await this.authority.check(p, 'admission', c);
    const result = await this.transact(async (tx) => {
      await this.operationLock(tx, scope, c.operationId);
      await this.authority.check(p, 'operation-lock', c);
      const old = await tx.moneyMovement.findUnique({
        where: {
          ownerScope_operationId: {
            ownerScope: scope,
            operationId: c.operationId,
          },
        },
      });
      if (c.kind === 'REFUND')
        await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id"=${c.paymentId}::uuid FOR UPDATE`;
      else await this.workerLock(tx, p.accountId);
      await this.authority.check(p, 'resource-lock', c);
      if (old) {
        if (
          old.kind !== c.kind ||
          old.amountMinor !== BigInt(c.amountMinor) ||
          old.paymentId !== (c.kind === 'REFUND' ? c.paymentId : null) ||
          old.workerAccountId !== (c.kind === 'WITHDRAWAL' ? p.accountId : null)
        )
          conflict();
        return old;
      }
      if (c.kind === 'REFUND') {
        const payment = await tx.payment.findUnique({
          where: { id: c.paymentId },
        });
        // Held funds may be refunded only through a separately authorized refund action;
        // no hold is removed. Released/paid refunds need a distinct reviewed clawback policy.
        if (!payment?.fundedAt || payment.releasedAt) conflict();
        const used = await tx.moneyMovement.aggregate({
          where: {
            paymentId: c.paymentId,
            kind: 'REFUND',
            state: { not: 'FAILED' },
          },
          _sum: { amountMinor: true },
        });
        if (
          (used._sum.amountMinor ?? 0n) + BigInt(c.amountMinor) >
          payment.grossMinor
        )
          conflict();
        await tx.payment.update({
          where: { id: payment.id },
          data: { version: { increment: 1 } },
        });
      } else if (
        (await this.available(tx, p.accountId)) < BigInt(c.amountMinor)
      )
        conflict();
      const m = await tx.moneyMovement.create({
        data: {
          ownerScope: scope,
          operationId: c.operationId,
          kind: c.kind,
          paymentId: c.kind === 'REFUND' ? c.paymentId : null,
          workerAccountId: c.kind === 'WITHDRAWAL' ? p.accountId : null,
          amountMinor: BigInt(c.amountMinor),
        },
      });
      await this.journal(tx, m, 'RESERVE');
      await this.event(tx, m);
      return m;
    });
    await this.authority.check(p, 'disclosure', result);
    return movementView(result);
  }
  async lookup(operationId: string, credential: string) {
    if (!uuid.test(operationId)) invalid();
    const p = await this.principal(credential);
    await this.authority.check(p, 'admission', { operationId });
    const m = await this.db.moneyMovement.findUnique({
      where: {
        ownerScope_operationId: {
          ownerScope: this.scope(p),
          operationId: operationId.toLowerCase(),
        },
      },
    });
    await this.authority.check(p, 'disclosure', m);
    // Missing/undisclosable lookup cannot authorize another operation or balance restoration.
    return m ? movementView(m) : null;
  }
  async reconcile(operationId: string, credential: string) {
    if (!uuid.test(operationId)) invalid();
    const p = await this.principal(credential),
      scope = this.scope(p);
    operationId = operationId.toLowerCase();
    await this.authority.check(p, 'admission', { operationId });
    const before = await this.db.moneyMovement.findUnique({
      where: { ownerScope_operationId: { ownerScope: scope, operationId } },
    });
    if (!before) conflict();
    await this.authority.check(p, 'disclosure', before);
    // Provider I/O occurs ONCE outside transaction/retry/locks; no creation or dispatch.
    const proof = Object.freeze({
      ...(await this.recovery.observe(Object.freeze({ ...before }))),
    });
    if (
      proof.movementId !== before.id ||
      proof.operationId !== operationId ||
      proof.amountMinor !== before.amountMinor.toString() ||
      proof.currency !== before.currency ||
      typeof proof.providerReference !== 'string' ||
      !/^[\x21-\x7e]{1,128}$/.test(proof.providerReference) ||
      !['PROCESSING', 'PAID', 'FAILED'].includes(proof.state) ||
      (proof.state === 'FAILED' && proof.finalNoTransfer !== true)
    )
      conflict();
    const result = await this.transact(async (tx) => {
      await this.operationLock(tx, scope, operationId);
      await this.authority.check(p, 'operation-lock', before);
      if (before.kind === 'REFUND')
        await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id"=${before.paymentId}::uuid FOR UPDATE`;
      else await this.workerLock(tx, p.accountId);
      await tx.$queryRaw`SELECT "id" FROM "MoneyMovement" WHERE "id"=${before.id}::uuid FOR UPDATE`;
      const m = await tx.moneyMovement.findUniqueOrThrow({
        where: { id: before.id },
      });
      await this.authority.check(p, 'resource-lock', m);
      if (
        m.providerReference &&
        m.providerReference !== proof.providerReference
      )
        conflict();
      if (m.state === 'PAID' || m.state === 'FAILED') {
        if (m.state !== proof.state) conflict();
        return m;
      }
      if (m.state === proof.state) return m;
      // Direct REQUESTED->PAID is represented by durable PROCESSING then PAID in one tx.
      let changed = m;
      if (m.state === 'REQUESTED' && proof.state === 'PAID') {
        changed = await tx.moneyMovement.update({
          where: { id: m.id },
          data: {
            state: 'PROCESSING',
            providerReference: proof.providerReference,
            version: { increment: 1 },
          },
        });
        await this.event(tx, changed);
      }
      changed = await tx.moneyMovement.update({
        where: { id: m.id },
        data: {
          state: proof.state,
          providerReference: proof.providerReference,
          version: { increment: 1 },
        },
      });
      if (proof.state === 'PAID' || proof.state === 'FAILED')
        await this.journal(
          tx,
          changed,
          proof.state === 'PAID' ? 'SETTLE' : 'RESTORE',
        );
      if (changed.paymentId)
        await tx.payment.update({
          where: { id: changed.paymentId },
          data: { version: { increment: 1 } },
        });
      await this.event(tx, changed);
      return changed;
    });
    await this.authority.check(p, 'disclosure', result);
    return movementView(result);
  }
  async history(credential: string, offset = 0, limit = 25) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 10000 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      invalid();
    const p = await this.principal(credential);
    await this.authority.check(p, 'admission', { kind: 'WITHDRAWAL' });
    const result = await this.transact(async (tx) => {
      await this.workerLock(tx, p.accountId);
      await this.authority.check(p, 'resource-lock', { kind: 'WITHDRAWAL' });
      const availableMinor = await this.available(tx, p.accountId);
      const rows = await tx.moneyMovement.findMany({
        where: { workerAccountId: p.accountId, kind: 'WITHDRAWAL' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
      });
      return {
        availableMinor: availableMinor.toString(),
        currency: 'LKR',
        items: rows.map(movementView),
      };
    });
    await this.authority.check(p, 'disclosure', result);
    return result;
  }
}
