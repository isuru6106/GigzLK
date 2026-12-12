import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database.service';
import { Prisma, type OnePaySandboxAttempt } from '../generated/prisma/client';
import { isPaymentTransactionConflict } from '../payments/payment-transaction-conflict';
import {
  CollectionConflict,
  OnePayCollectionAuthority,
  type CollectionPrincipal,
  type StatusOutcome,
} from './collection.ports';

// Only local transactions retry. No provider request is made under these locks.
export class OnePayCollectionRepository {
  constructor(
    private readonly db: DatabaseService,
    private readonly authority: OnePayCollectionAuthority,
  ) {}
  private async transaction<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await this.db.$transaction(run, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 15000,
        });
      } catch (error) {
        if (i >= 2 || !isPaymentTransactionConflict(error)) throw error;
      }
    }
  }
  async reserve(
    principal: CollectionPrincipal,
    paymentId: string,
    operationId: string,
    appId: string,
  ) {
    const id = randomUUID();
    return this.transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['onepay-sandbox', principal.scope, operationId])}, 0))::text`;
      const first = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!first) throw new CollectionConflict();
      await this.authority.check(principal, 'operation-lock', first);
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${paymentId}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      await this.authority.check(principal, 'payment-lock', payment);
      const existing = await tx.onePaySandboxAttempt.findUnique({
        where: {
          ownerScope_operationId: { ownerScope: principal.scope, operationId },
        },
      });
      if (existing) {
        if (
          existing.paymentId !== paymentId ||
          existing.appId !== appId ||
          existing.assignmentId !== payment.assignmentId ||
          existing.grossMinor !== payment.grossMinor ||
          existing.currency !== payment.currency
        )
          throw new CollectionConflict();
        return { fresh: false, attempt: existing };
      }
      if (
        payment.fundedAt ||
        payment.releasedAt ||
        (await tx.onePaySandboxAttempt.findUnique({ where: { paymentId } }))
      )
        throw new CollectionConflict();
      await this.authority.check(principal, 'record', payment);
      const attempt = await tx.onePaySandboxAttempt.create({
        data: {
          id,
          ownerScope: principal.scope,
          operationId,
          paymentId,
          assignmentId: payment.assignmentId,
          appId,
          grossMinor: payment.grossMinor,
          currency: payment.currency,
        },
      });
      return { fresh: true, attempt };
    });
  }
  byOperation(ownerScope: string, operationId: string) {
    return this.db.onePaySandboxAttempt.findUnique({
      where: { ownerScope_operationId: { ownerScope, operationId } },
    });
  }
  byProvider(appId: string, providerTransactionId: string) {
    return this.db.onePaySandboxAttempt.findUnique({
      where: { appId_providerTransactionId: { appId, providerTransactionId } },
    });
  }
  async acknowledged(
    principal: CollectionPrincipal,
    original: OnePaySandboxAttempt,
    transactionId: string,
  ) {
    return this.locked(principal, original, async (tx, attempt) => {
      if (
        attempt.providerTransactionId &&
        attempt.providerTransactionId !== transactionId
      )
        throw new CollectionConflict();
      await this.authority.check(principal, 'record', attempt);
      return tx.onePaySandboxAttempt.update({
        where: { id: attempt.id },
        data: {
          providerTransactionId: transactionId,
          state: attempt.state === 'COLLECTED' ? 'COLLECTED' : 'CHECKOUT_READY',
        },
      });
    });
  }
  async pending(
    principal: CollectionPrincipal,
    original: OnePaySandboxAttempt,
    reviewRequired = false,
  ) {
    return this.locked(principal, original, async (tx, attempt) => {
      await this.authority.check(principal, 'record', attempt);
      return tx.onePaySandboxAttempt.update({
        where: { id: attempt.id },
        data: {
          state:
            attempt.state === 'COLLECTED' ? 'COLLECTED' : 'RECOVERY_PENDING',
          reviewRequired: attempt.reviewRequired || reviewRequired,
        },
      });
    });
  }
  async collected(
    principal: CollectionPrincipal,
    original: OnePaySandboxAttempt,
    proof: Extract<StatusOutcome, { kind: 'paid' }>,
  ) {
    return this.locked(principal, original, async (tx, attempt) => {
      if (
        proof.transactionId !== attempt.providerTransactionId ||
        proof.currency !== attempt.currency ||
        proof.grossMinor !== attempt.grossMinor
      )
        throw new CollectionConflict();
      await this.authority.check(principal, 'record', attempt);
      if (attempt.state === 'COLLECTED') return attempt;
      await tx.onePaySandboxReceipt.create({
        data: {
          attemptId: attempt.id,
          providerTransactionId: proof.transactionId,
          grossMinor: proof.grossMinor,
          currency: proof.currency,
        },
      });
      await tx.onePaySandboxEvent.create({
        data: { eventId: randomUUID(), attemptId: attempt.id },
      });
      await tx.onePaySandboxJournal.create({
        data: {
          attemptId: attempt.id,
          debitMinor: proof.grossMinor,
          creditMinor: proof.grossMinor,
          commissionQuoteMinor: (proof.grossMinor + 5n) / 10n,
          netQuoteMinor: proof.grossMinor - (proof.grossMinor + 5n) / 10n,
          currency: proof.currency,
        },
      });
      return tx.onePaySandboxAttempt.update({
        where: { id: attempt.id },
        data: { state: 'COLLECTED', collectedAt: new Date() },
      });
    });
  }
  private locked<T>(
    principal: CollectionPrincipal,
    original: OnePaySandboxAttempt,
    run: (
      tx: Prisma.TransactionClient,
      attempt: OnePaySandboxAttempt,
    ) => Promise<T>,
  ): Promise<T> {
    return this.transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${original.paymentId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "OnePaySandboxAttempt" WHERE "id" = ${original.id}::uuid FOR UPDATE`;
      const attempt = await tx.onePaySandboxAttempt.findUniqueOrThrow({
        where: { id: original.id },
      });
      if (
        attempt.ownerScope !== principal.scope ||
        attempt.operationId !== original.operationId ||
        attempt.appId !== original.appId
      )
        throw new CollectionConflict();
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: attempt.paymentId },
      });
      await this.authority.check(principal, 'payment-lock', attempt);
      if (
        payment.assignmentId !== attempt.assignmentId ||
        payment.grossMinor !== attempt.grossMinor ||
        payment.currency !== attempt.currency
      )
        throw new CollectionConflict();
      return run(tx, attempt);
    });
  }
}
