import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { Prisma } from '../generated/prisma/client';
import { isPaymentTransactionConflict } from './payment-transaction-conflict';
import {
  PaymentHoldAuthority,
  type HoldPrincipal,
} from './payment-hold.authority';

export interface HoldCommand {
  operationId: string;
  action: 'PLACE' | 'REMOVE';
  holdReference: string;
  paymentId: string;
  assignmentId: string;
  contractId: string;
  assignmentRevision: number;
  acceptedContractRevision: number;
  disputeId: string;
  decisionId: string | null;
}

export class HoldConflictError extends Error {}

// Internal application foundation only: no controller or financial dispatch.
@Injectable()
export class PaymentHoldService {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: PaymentHoldAuthority,
  ) {}

  async submit(input: HoldCommand): Promise<Prisma.JsonValue> {
    const command = this.normalize(input);
    const principal = await this.principal();
    await this.authority.check(principal, 'admission', command);
    const { operationId, ...business } = command;
    const binding = { bindingVersion: 1, ...business };
    const holdBinding = {
      paymentId: command.paymentId,
      assignmentId: command.assignmentId,
      contractId: command.contractId,
      assignmentRevision: command.assignmentRevision,
      acceptedContractRevision: command.acceptedContractRevision,
      disputeId: command.disputeId,
      placementDecisionId: command.decisionId,
    };
    const key = { ownerScope: principal.serviceId, operationId };
    let result: Prisma.JsonValue | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await this.database.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['payment-hold-operation', principal.serviceId, operationId])}, 0))::text`;
            await this.authority.check(principal, 'operation-lock', command);
            const previous = await tx.paymentHoldOperation.findUnique({
              where: { ownerScope_operationId: key },
            });
            if (previous) {
              if (!this.same(previous.binding, binding)) {
                throw new HoldConflictError('OPERATION_BINDING_CONFLICT');
              }
              return previous.result;
            }
            await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${command.paymentId}::uuid FOR UPDATE`;
            await this.authority.check(principal, 'payment-lock', command);
            const payment = await tx.payment.findUnique({
              where: { id: command.paymentId },
            });
            await this.authority.check(principal, 'mutation', command);
            const holdKey = {
              ownerScope: principal.serviceId,
              holdReference: command.holdReference,
            };
            const hold = await tx.paymentHold.findUnique({
              where: { ownerScope_holdReference: holdKey },
            });
            // A reference is permanently bound even when this attempt targets a different payment.
            const expectedHoldBinding =
              command.action === 'REMOVE' && hold
                ? {
                    ...holdBinding,
                    placementDecisionId: (hold.binding as Prisma.JsonObject)
                      .placementDecisionId,
                  }
                : holdBinding;
            if (hold && !this.same(hold.binding, expectedHoldBinding)) {
              throw new HoldConflictError('HOLD_BINDING_CONFLICT');
            }
            let outcome: string;
            let changed = false;
            if (!payment || payment.assignmentId !== command.assignmentId) {
              outcome = 'PAYMENT_BINDING_NOT_FOUND';
            } else if (command.action === 'PLACE' && hold) {
              outcome = hold.removedAt ? 'HOLD_REMOVED' : 'PLACED';
            } else if (command.action === 'REMOVE' && !hold) {
              outcome = 'HOLD_NOT_FOUND';
            } else if (command.action === 'REMOVE' && hold?.removedAt) {
              outcome = 'ALREADY_REMOVED';
            } else if (payment.releasedAt) {
              outcome = 'PAYMENT_RELEASED';
            } else if (command.action === 'PLACE') {
              await tx.paymentHold.create({
                data: {
                  ...holdKey,
                  paymentId: payment.id,
                  binding: holdBinding,
                },
              });
              outcome = 'PLACED';
              changed = true;
            } else {
              await tx.paymentHold.update({
                where: { ownerScope_holdReference: holdKey },
                data: { removedAt: new Date() },
              });
              outcome = 'REMOVED';
              changed = true;
            }
            const version = changed
              ? (
                  await tx.payment.update({
                    where: { id: command.paymentId },
                    data: { version: { increment: 1 } },
                  })
                ).version
              : (payment?.version ?? null);
            const saved = {
              operationId,
              action: command.action,
              outcome,
              paymentId: command.paymentId,
              holdReference: command.holdReference,
              paymentVersion: version,
            };
            await tx.paymentHoldOperation.create({
              data: { ...key, binding, result: saved },
            });
            return saved;
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            timeout: 15000,
            maxWait: 5000,
          },
        );
        break;
      } catch (error) {
        if (!isPaymentTransactionConflict(error) || attempt === 2) throw error;
      }
    }
    if (result === undefined) throw new Error('HOLD_STORAGE_UNAVAILABLE');
    await this.authority.disclose(principal, { binding, result });
    return result;
  }

  async lookup(operationId: string): Promise<Prisma.JsonValue | null> {
    const id = this.uuid(operationId);
    const principal = await this.principal();
    await this.authority.check(principal, 'lookup', { operationId: id });
    const operation = await this.database.paymentHoldOperation.findUnique({
      where: {
        ownerScope_operationId: {
          ownerScope: principal.serviceId,
          operationId: id,
        },
      },
    });
    // Actual binding is supplied to current disclosure checks, never returned as proof.
    await this.authority.disclose(
      principal,
      operation
        ? { binding: operation.binding, result: operation.result }
        : null,
    );
    return operation?.result ?? null;
  }

  private async principal(): Promise<HoldPrincipal> {
    const principal = await this.authority.admit();
    if (
      typeof principal?.serviceId !== 'string' ||
      !/^[\x21-\x7e]{1,200}$/.test(principal.serviceId)
    )
      throw new Error('INVALID_VERIFIED_OWNER');
    return Object.freeze({ serviceId: principal.serviceId });
  }

  private same(a: unknown, b: unknown): boolean {
    // JSONB may reorder keys. Compare the fixed flat, scalar binding by sorted keys.
    const canonical = (value: unknown) =>
      JSON.stringify(
        Object.entries(value as Record<string, unknown>).sort(([x], [y]) =>
          x.localeCompare(y),
        ),
      );
    return canonical(a) === canonical(b);
  }

  private uuid(value: string): string {
    if (
      typeof value !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    )
      throw new Error('INVALID_HOLD_INPUT');
    return value.toLowerCase();
  }

  private normalize(input: HoldCommand) {
    if (
      !input ||
      (input.action !== 'PLACE' && input.action !== 'REMOVE') ||
      !Number.isSafeInteger(input.assignmentRevision) ||
      input.assignmentRevision < 1 ||
      !Number.isSafeInteger(input.acceptedContractRevision) ||
      input.acceptedContractRevision < 1 ||
      Object.keys(input).some(
        (key) =>
          ![
            'operationId',
            'action',
            'holdReference',
            'paymentId',
            'assignmentId',
            'contractId',
            'assignmentRevision',
            'acceptedContractRevision',
            'disputeId',
            'decisionId',
          ].includes(key),
      )
    )
      throw new Error('INVALID_HOLD_INPUT');
    return Object.freeze({
      operationId: this.uuid(input.operationId),
      action: input.action,
      holdReference: this.uuid(input.holdReference),
      paymentId: this.uuid(input.paymentId),
      assignmentId: this.uuid(input.assignmentId),
      contractId: this.uuid(input.contractId),
      assignmentRevision: input.assignmentRevision,
      acceptedContractRevision: input.acceptedContractRevision,
      disputeId: this.uuid(input.disputeId),
      decisionId:
        input.decisionId === null ? null : this.uuid(input.decisionId),
    });
  }
}
