import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseService } from '../database.service';
import { Prisma, type PayHereAttempt } from '../generated/prisma/client';
import { isPaymentTransactionConflict } from '../payments/payment-transaction-conflict';
import {
  PayHereCollectionAuthority,
  validId,
  type CollectionPrincipal,
} from './collection.ports';
import {
  PayHereCheckout,
  CollectionConflict,
  CollectionUnavailable,
  buyerFields,
  type VerifiedNotify,
} from './payhere.provider';

type CollectionResult = Readonly<{
  attemptId: string;
  paymentId: string;
  orderId: string;
  environment: 'SANDBOX';
  state: string;
  reviewRequired: boolean;
  checkout?: ReturnType<PayHereCheckout['checkout']>;
}>;
export class PayHereCollectionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly authority: PayHereCollectionAuthority,
    private readonly provider: PayHereCheckout,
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
      } catch (e) {
        if (i >= 2 || !isPaymentTransactionConflict(e)) throw e;
      }
    }
  }
  private async admit(
    action: 'checkout' | 'lookup' | 'reconcile',
    resource: string,
  ) {
    this.provider.current();
    const p = Object.freeze({
      ...(await this.authority.admit(action, resource)),
    });
    if (typeof p.scope !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(p.scope))
      throw new CollectionUnavailable();
    return p;
  }
  private configurationBinding() {
    return createHash('sha256')
      .update(JSON.stringify(this.provider.configuration))
      .digest('hex');
  }
  private requireAttempt(a: PayHereAttempt) {
    this.provider.current();
    if (
      a.provider !== 'PAYHERE' ||
      a.environment !== 'SANDBOX' ||
      a.merchantId !== this.provider.configuration.merchantId ||
      a.configBinding !== this.configurationBinding()
    )
      throw new CollectionConflict();
  }
  async checkout(
    paymentId: string,
    operationId: string,
  ): Promise<CollectionResult> {
    validId(paymentId);
    validId(operationId);
    const p = await this.admit('checkout', paymentId);
    const original = await this.transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['payhere', p.scope, operationId])},0))::text`;
      const first = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!first) throw new CollectionConflict();
      await this.authority.check(p, 'operation-lock', first);
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id=${paymentId}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      await this.authority.check(p, 'payment-lock', payment);
      const old = await tx.payHereAttempt.findUnique({
        where: { ownerScope_operationId: { ownerScope: p.scope, operationId } },
      });
      if (old) {
        this.requireAttempt(old);
        if (
          old.paymentId !== paymentId ||
          old.assignmentId !== payment.assignmentId ||
          old.grossMinor !== payment.grossMinor ||
          old.currency !== payment.currency
        )
          throw new CollectionConflict();
        return old;
      }
      if (
        payment.fundedAt ||
        payment.releasedAt ||
        payment.grossMinor < 1n ||
        payment.currency !== 'LKR' ||
        (await tx.onePaySandboxAttempt.findUnique({ where: { paymentId } })) ||
        (await tx.payHereAttempt.findUnique({ where: { paymentId } }))
      )
        throw new CollectionConflict();
      await this.authority.check(p, 'record', payment);
      this.provider.current();
      return tx.payHereAttempt.create({
        data: {
          id: randomUUID(),
          ownerScope: p.scope,
          operationId,
          paymentId,
          assignmentId: payment.assignmentId,
          orderId: 'PH' + randomBytes(12).toString('hex').toUpperCase(),
          merchantId: this.provider.configuration.merchantId,
          grossMinor: payment.grossMinor,
          currency: payment.currency,
          configBinding: this.configurationBinding(),
        },
      });
    });
    // Existing/exposed attempts are lookup-only. Browser re-post of an already
    // disclosed hosted form is not remotely deduplicated by PayHere; never reissue it.
    if (original.checkoutExposed) return this.disclose(p, original);
    const payment = await this.db.payment.findUniqueOrThrow({
      where: { id: paymentId },
    });
    const customer = buyerFields(await this.authority.customer(p, payment));
    const prepared = await this.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id=${paymentId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "PayHereAttempt" WHERE id=${original.id}::uuid FOR UPDATE`;
      const a = await tx.payHereAttempt.findUniqueOrThrow({
        where: { id: original.id },
      });
      this.requireAttempt(a);
      const currentPayment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      await this.authority.check(p, 'payment-lock', currentPayment);
      if (
        a.ownerScope !== p.scope ||
        a.operationId !== operationId ||
        a.grossMinor !== currentPayment.grossMinor ||
        a.assignmentId !== currentPayment.assignmentId ||
        currentPayment.fundedAt ||
        currentPayment.releasedAt
      )
        throw new CollectionConflict();
      if (a.checkoutExposed) return { attempt: a, form: null };
      await this.authority.check(p, 'record', a);
      this.provider.current();
      const form = this.provider.checkout(a.orderId, a.grossMinor, customer);
      const attempt = await tx.payHereAttempt.update({
        where: { id: a.id },
        data: { checkoutExposed: true, state: 'CHECKOUT_PREPARED' },
      });
      return { attempt, form };
    });
    const result = await this.disclose(p, prepared.attempt);
    // Exposure marker commits before disclosing form/hash. Lost response/revoked
    // disclosure retains the original identity for manual reconciliation.
    return Object.freeze({
      ...result,
      ...(prepared.form ? { checkout: prepared.form } : {}),
    });
  }
  async lookup(operationId: string) {
    validId(operationId);
    const p = await this.admit('lookup', operationId);
    const attempt = await this.db.payHereAttempt.findUnique({
      where: { ownerScope_operationId: { ownerScope: p.scope, operationId } },
    });
    if (!attempt) {
      this.provider.current();
      throw new CollectionUnavailable();
    }
    return this.disclose(p, attempt);
  }
  async reconcile(operationId: string) {
    // Checkout secret is NOT Merchant API OAuth. A missing search result is not
    // confirmed absence; no fabricated retrieval client or replacement attempt.
    validId(operationId);
    const p = await this.admit('reconcile', operationId);
    const a = await this.db.payHereAttempt.findUnique({
      where: { ownerScope_operationId: { ownerScope: p.scope, operationId } },
    });
    if (!a) throw new CollectionUnavailable();
    const result = await this.disclose(p, a);
    return Object.freeze({
      ...result,
      reconciliation: 'MANUAL_PROVIDER_RECONCILIATION_REQUIRED' as const,
    });
  }
  private async disclose(p: CollectionPrincipal, a: PayHereAttempt) {
    this.requireAttempt(a);
    await this.authority.check(p, 'disclosure', a);
    this.provider.current();
    return Object.freeze({
      attemptId: a.id,
      paymentId: a.paymentId,
      orderId: a.orderId,
      environment: 'SANDBOX' as const,
      state: a.state,
      reviewRequired: a.reviewRequired,
    });
  }
  async notify(raw: Uint8Array, contentType: string) {
    const proof = this.provider.verify(raw, contentType);
    return this.applyNotify(proof);
  }
  private async journal(
    tx: Prisma.TransactionClient,
    a: PayHereAttempt,
    phase: 'COLLECTION' | 'CHARGEBACK',
  ) {
    const debit =
        phase === 'COLLECTION'
          ? 'SANDBOX_PROVIDER_CLEARING'
          : 'SANDBOX_COLLECTION',
      credit =
        phase === 'COLLECTION'
          ? 'SANDBOX_COLLECTION'
          : 'SANDBOX_PROVIDER_CLEARING';
    const quote = (a.grossMinor + 5n) / 10n;
    await tx.payHereCollectionJournal.create({
      data: {
        attemptId: a.id,
        phase,
        debitAccount: debit,
        creditAccount: credit,
        debitMinor: a.grossMinor,
        creditMinor: a.grossMinor,
        commissionQuoteMinor: quote,
        netQuoteMinor: a.grossMinor - quote,
        currency: 'LKR',
      },
    });
    await tx.payHereCollectionEvent.create({
      data: { eventId: randomUUID(), attemptId: a.id, phase },
    });
  }
  private async applyNotify(proof: VerifiedNotify) {
    this.provider.requireVerified(proof);
    const original = await this.db.payHereAttempt.findUnique({
      where: { orderId: proof.orderId },
    });
    if (!original) throw new CollectionConflict();
    await this.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id=${original.paymentId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "PayHereAttempt" WHERE id=${original.id}::uuid FOR UPDATE`;
      const a = await tx.payHereAttempt.findUniqueOrThrow({
        where: { id: original.id },
      });
      this.requireAttempt(a);
      this.callback(a);
      this.provider.requireVerified(proof);
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: a.paymentId },
      });
      if (
        !a.checkoutExposed ||
        a.orderId !== proof.orderId ||
        a.merchantId !== proof.merchantId ||
        a.grossMinor !== proof.amountMinor ||
        a.currency !== proof.currency ||
        a.grossMinor !== payment.grossMinor ||
        a.currency !== payment.currency ||
        a.assignmentId !== payment.assignmentId ||
        (a.providerPaymentId !== null &&
          a.providerPaymentId !== proof.paymentId)
      )
        throw new CollectionConflict();
      const old = await tx.payHereNotifyReceipt.findUnique({
        where: {
          attemptId_statusCode: { attemptId: a.id, statusCode: proof.status },
        },
      });
      if (old) {
        if (
          old.fingerprint !== proof.fingerprint ||
          old.providerPaymentId !== proof.paymentId
        )
          throw new CollectionConflict();
        this.callback(a);
        return;
      }
      await tx.payHereNotifyReceipt.create({
        data: {
          attemptId: a.id,
          statusCode: proof.status,
          fingerprint: proof.fingerprint,
          providerPaymentId: proof.paymentId,
        },
      });
      let state = a.state,
        reviewRequired = a.reviewRequired;
      if (
        proof.status === '2' &&
        !(await tx.payHereCollectionJournal.findUnique({
          where: { attemptId_phase: { attemptId: a.id, phase: 'COLLECTION' } },
        }))
      ) {
        await this.journal(tx, a, 'COLLECTION');
        const priorChargeback = await tx.payHereNotifyReceipt.findUnique({
          where: {
            attemptId_statusCode: { attemptId: a.id, statusCode: '-3' },
          },
        });
        if (priorChargeback) {
          await this.journal(tx, a, 'CHARGEBACK');
          state = 'CHARGEDBACK';
          reviewRequired = true;
        } else state = 'COLLECTED';
      } else if (proof.status === '-3') {
        reviewRequired = true;
        const collected = await tx.payHereCollectionJournal.findUnique({
          where: { attemptId_phase: { attemptId: a.id, phase: 'COLLECTION' } },
        });
        if (collected) {
          await this.journal(tx, a, 'CHARGEBACK');
          state = 'CHARGEDBACK';
        }
        // Early chargeback is retained, then paired with success atomically if
        // success arrives later. No negative uncollected journal is fabricated.
      } else if (!['COLLECTED', 'CHARGEDBACK'].includes(state)) {
        if (proof.status === '0' && !['CANCELLED', 'FAILED'].includes(state))
          state = 'PENDING';
        if (proof.status === '-1') state = 'CANCELLED';
        if (proof.status === '-2') state = 'FAILED';
      }
      this.callback(a);
      this.provider.requireVerified(proof);
      const updated = await tx.payHereAttempt.update({
        where: { id: a.id },
        data: { providerPaymentId: proof.paymentId, state, reviewRequired },
      });
      // The final persistence operation can wait too. Withdrawal here must
      // abort the same receipt/journal/event transaction, not merely hide ACK.
      this.requireAttempt(updated);
      this.provider.requireVerified(proof);
      this.callback(updated);
    });
    this.provider.requireVerified(proof);
    this.callback(original);
    return 'OK';
  }
  private callback(a: PayHereAttempt) {
    const result: unknown = this.authority.callback(a);
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function')
        void Promise.resolve(result).catch(() => {});
      throw new CollectionUnavailable();
    }
  }
}
