import {
  PaymentMutationAuthority,
  exactEvidence,
  sameEvidence,
  type LockedApprovalCheck,
} from './completion-evidence';
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { Prisma } from '../generated/prisma/client';
import { toPaymentResponse } from './payment-response';
import { isPaymentTransactionConflict } from './payment-transaction-conflict';

export class ApprovalConflictError extends Error {
  constructor(
    readonly code:
      'PAYMENT_NOT_FOUND' | 'PAYMENT_STATE_CONFLICT' | 'IDEMPOTENCY_CONFLICT',
  ) {
    super(code);
    this.name = 'ApprovalConflictError';
  }
}

@Injectable()
export class PaymentApprovalRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: PaymentMutationAuthority = new PaymentMutationAuthority(),
  ) {}

  async approve(
    paymentId: string,
    callerId: string,
    idempotencyKey: string,
    expectedVersion: number,
    lockedCheck?: LockedApprovalCheck,
  ): Promise<Prisma.JsonValue> {
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (
      !uuidPattern.test(paymentId) ||
      !uuidPattern.test(callerId) ||
      typeof idempotencyKey !== 'string' ||
      !/^[\x21-\x7E]{1,128}$/.test(idempotencyKey) ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      throw new Error('Invalid internal approval input');
    }

    // UUIDs represent the same identity regardless of letter case.
    paymentId = paymentId.toLowerCase();
    callerId = callerId.toLowerCase();

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.database.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['approval', callerId, idempotencyKey])},0))::text`;
            await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${paymentId}::uuid FOR UPDATE`;
            const payment = await tx.payment.findUnique({
              where: { id: paymentId },
              include: { ownedHolds: { where: { removedAt: null } } },
            });
            if (!payment) throw new ApprovalConflictError('PAYMENT_NOT_FOUND');
            const evidence = exactEvidence(
              await (lockedCheck
                ? lockedCheck(payment)
                : this.authority.check(payment, callerId, 'APPROVE')),
              payment.assignmentId,
            );
            if (evidence.approvedBy !== callerId)
              throw new ApprovalConflictError('PAYMENT_STATE_CONFLICT');
            const previous = await tx.paymentApprovalRequest.findUnique({
              where: { callerId_idempotencyKey: { callerId, idempotencyKey } },
            });
            if (previous) {
              if (previous.paymentId !== paymentId)
                throw new ApprovalConflictError('IDEMPOTENCY_CONFLICT');
              const saved = await tx.paymentCompletionBinding.findUnique({
                where: { paymentId },
              });
              if (
                !saved ||
                !sameEvidence(
                  exactEvidence(saved.evidence, payment.assignmentId),
                  evidence,
                )
              )
                throw new ApprovalConflictError('PAYMENT_STATE_CONFLICT');
              return previous.response;
            }
            if (
              payment.version !== expectedVersion ||
              !payment.fundedAt ||
              payment.approvedAt ||
              payment.releasedAt ||
              payment.holdActive ||
              payment.ownedHolds.length > 0
            ) {
              throw new ApprovalConflictError('PAYMENT_STATE_CONFLICT');
            }

            if (
              (await tx.moneyMovement.count({
                where: { paymentId, kind: 'REFUND', state: { not: 'FAILED' } },
              })) > 0
            )
              throw new ApprovalConflictError('PAYMENT_STATE_CONFLICT');
            await tx.paymentCompletionBinding.create({
              data: {
                paymentId,
                evidence: { ...evidence },
                workerAccountId: evidence.workerAccountId,
              },
            });
            const changed = await tx.payment.updateMany({
              where: {
                id: paymentId,
                version: expectedVersion,
                fundedAt: { not: null },
                approvedAt: null,
                releasedAt: null,
                holdActive: false,
                ownedHolds: { none: { removedAt: null } },
              },
              data: {
                approvedAt: new Date(),
                version: { increment: 1 },
              },
            });

            if (changed.count !== 1) {
              throw new ApprovalConflictError('PAYMENT_STATE_CONFLICT');
            }

            const approved = await tx.payment.findUniqueOrThrow({
              where: { id: paymentId },
              include: { ownedHolds: { where: { removedAt: null } } },
            });

            const response = toPaymentResponse(approved);

            await tx.paymentApprovalRequest.create({
              data: {
                callerId,
                idempotencyKey,
                paymentId,
                response,
              },
            });

            return response;
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 15000,
          },
        );
      } catch (error) {
        const retryable = isPaymentTransactionConflict(error);

        if (!retryable || attempt === 2) {
          throw error;
        }
      }
    }

    throw new Error('Approval could not be completed');
  }
}
