import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { Prisma } from '../generated/prisma/client';
import { exactEvidence } from './completion-evidence';

export interface FinancialPrincipal {
  readonly serviceId: string;
  readonly accountId: string;
}
export interface FinancialParties {
  readonly assignmentId: string;
  readonly workerAccountId: string;
  readonly publisherAccountId: string;
  readonly contractRevision: number;
}
export interface FinancialAdmission {
  verify(): Promise<FinancialPrincipal>;
  parties(assignmentId: string): Promise<FinancialParties>;
  requireRead(paymentId: string): Promise<void>;
}
@Injectable()
export class FinancialReadAuthority {
  admit(_credential: string): Promise<FinancialAdmission> {
    void _credential;
    return Promise.reject(
      new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' }),
    );
  }
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const concealed = () => new NotFoundException({ code: 'PAYMENT_NOT_FOUND' });
function escape(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}
@Injectable()
export class FinancialHistoryService {
  constructor(
    private readonly db: DatabaseService,
    private readonly authority: FinancialReadAuthority,
  ) {}
  private async check(
    admission: FinancialAdmission,
    principal: FinancialPrincipal,
    paymentId: string,
    assignmentId: string,
  ) {
    const current = await admission.verify();
    if (
      !current ||
      current.accountId !== principal.accountId ||
      current.serviceId !== principal.serviceId
    )
      throw concealed();
    const parties = await admission.parties(assignmentId);
    if (
      !parties ||
      parties.assignmentId !== assignmentId ||
      !uuid.test(parties.workerAccountId) ||
      !uuid.test(parties.publisherAccountId) ||
      !Number.isSafeInteger(parties.contractRevision) ||
      parties.contractRevision < 1 ||
      parties.workerAccountId === parties.publisherAccountId ||
      ![parties.workerAccountId, parties.publisherAccountId].includes(
        principal.accountId,
      )
    )
      throw concealed();
    await admission.requireRead(paymentId);
    const final = await admission.verify();
    if (
      !final ||
      final.accountId !== principal.accountId ||
      final.serviceId !== principal.serviceId
    )
      throw concealed();
    return Object.freeze({ ...parties });
  }
  private async read<T>(
    credential: string,
    paymentId: string,
    run: (
      tx: Prisma.TransactionClient,
      assignmentId: string,
      worker: string,
    ) => Promise<T>,
  ): Promise<T> {
    if (!uuid.test(paymentId))
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    const admission = await this.authority.admit(credential);
    const verified = await admission.verify();
    if (
      !verified ||
      !uuid.test(verified.accountId) ||
      !/^[\x21-\x7e]{1,200}$/.test(verified.serviceId)
    )
      throw concealed();
    const principal = Object.freeze({
      accountId: verified.accountId,
      serviceId: verified.serviceId,
    });
    // One committed snapshot; current external disclosure policy is re-evaluated outside it.
    const result = await this.db.$transaction(
      async (tx) => {
        const payment = await tx.payment.findUnique({
          where: { id: paymentId },
        });
        if (!payment) throw concealed();
        const parties = await this.check(
          admission,
          principal,
          paymentId,
          payment.assignmentId,
        );
        const binding = await tx.paymentCompletionBinding.findUnique({
          where: { paymentId },
        });
        if (binding) {
          const evidence = exactEvidence(
            binding.evidence,
            payment.assignmentId,
          );
          if (
            binding.workerAccountId !== parties.workerAccountId ||
            evidence.workerAccountId !== parties.workerAccountId ||
            evidence.approvedBy !== parties.publisherAccountId ||
            evidence.contractRevision !== parties.contractRevision
          )
            throw concealed();
        }
        const value = await run(
          tx,
          payment.assignmentId,
          parties.workerAccountId,
        );
        return { value, assignmentId: payment.assignmentId, parties };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 15000,
      },
    );
    const current = await this.check(
      admission,
      principal,
      paymentId,
      result.assignmentId,
    );
    if (
      current.workerAccountId !== result.parties.workerAccountId ||
      current.publisherAccountId !== result.parties.publisherAccountId ||
      current.contractRevision !== result.parties.contractRevision
    )
      throw concealed();
    return result.value;
  }
  history(credential: string, paymentId: string, offset = 0, limit = 25) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 10000 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new BadRequestException({ code: 'INVALID_REQUEST' });
    return this.read(credential, paymentId, async (tx) => {
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      const journal = await tx.releaseJournal.findUnique({
        where: { paymentId },
      });
      const [movements, refund, holds] = await Promise.all([
        tx.moneyMovement.findMany({
          where: { paymentId, kind: 'REFUND' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: offset,
          take: limit,
        }),
        tx.moneyMovement.aggregate({
          where: { paymentId, kind: 'REFUND', state: 'PAID' },
          _sum: { amountMinor: true },
        }),
        tx.paymentHold.count({ where: { paymentId, removedAt: null } }),
      ]);
      const refunded = refund._sum.amountMinor ?? 0n;
      return {
        paymentId,
        assignmentId: payment.assignmentId,
        currency: 'LKR',
        collection: {
          confirmedFundedAt: payment.fundedAt?.toISOString() ?? null,
          grossMinor: payment.grossMinor.toString(),
        },
        release: journal
          ? {
              transactionId: journal.id,
              grossMinor: journal.grossMinor.toString(),
              commissionMinor: journal.commissionMinor.toString(),
              workerPayableMinor: journal.netMinor.toString(),
              at: journal.createdAt.toISOString(),
            }
          : null,
        currentRestrictions: {
          legacyHold: payment.holdActive,
          activeOwnedHoldCount: holds,
        },
        totals: {
          confirmedRefundMinor: refunded.toString(),
          retainedFundingMinor: (payment.fundedAt
            ? payment.grossMinor - refunded
            : 0n
          ).toString(),
        },
        // Retained funding is NOT available worker balance or merchant settlement.
        refunds: movements.map((m) => ({
          transactionId: m.id,
          amountMinor: m.amountMinor.toString(),
          state: m.state,
          at: m.createdAt.toISOString(),
        })),
        offset,
        limit,
      };
    });
  }
  document(credential: string, paymentId: string) {
    return this.read(
      credential,
      paymentId,
      async (tx, assignmentId, worker) => {
        const journal = await tx.releaseJournal.findUnique({
          where: { paymentId },
        });
        const binding = await tx.paymentCompletionBinding.findUnique({
          where: { paymentId },
        });
        if (!journal || !binding || binding.workerAccountId !== worker)
          throw concealed();
        const evidence = binding.evidence as Record<string, Prisma.JsonValue>;
        if (
          evidence.assignmentId !== assignmentId ||
          !Number.isSafeInteger(evidence.contractRevision) ||
          Number(evidence.contractRevision) < 1
        )
          throw concealed();
        const metadata = {
          type: 'INTERNAL_RELEASE_STATEMENT',
          documentNumber: `REL-${journal.id}`,
          transactionId: journal.id,
          assignmentId,
          acceptedContractRevision: Number(evidence.contractRevision),
          currency: 'LKR',
          grossMinor: journal.grossMinor.toString(),
          commissionMinor: journal.commissionMinor.toString(),
          netMinor: journal.netMinor.toString(),
          netMeaning:
            'Worker payable recorded by internal release; not confirmed bank payout or merchant settlement',
          issuedAt: journal.createdAt.toISOString(),
          taxInvoice: false,
        };
        const fields = Object.entries(metadata)
          .map(
            ([k, v]) =>
              `<tr><th>${escape(k)}</th><td>${escape(String(v))}</td></tr>`,
          )
          .join('');
        return {
          metadata,
          printableHtml: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Internal release statement</title><h1>Internal release statement</h1><p>Not a tax invoice, customer collection receipt or proof of worker payout.</p><table>${fields}</table></html>`,
        };
      },
    );
  }
}
