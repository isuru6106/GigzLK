import type { OnePaySandboxAttempt } from '../generated/prisma/client';
import { OnePayCollectionRepository } from './collection.repository';
import {
  CollectionConflict,
  CollectionUnavailable,
  OnePayCallbackVerifier,
  OnePayCollectionAuthority,
  scopeValid,
  validId,
  type CollectionPrincipal,
  type OnePayProvider,
} from './collection.ports';

export interface SandboxCollectionResult {
  attemptId: string;
  paymentId: string;
  environment: 'SANDBOX';
  state: OnePaySandboxAttempt['state'];
  reviewRequired: boolean;
  checkoutUrl?: string;
}

// Explicit application composition only. No controller/module installs an
// accepting provider, business authorization, callback verifier or network call.
export class OnePaySandboxCollectionService {
  private readonly appId: string;
  constructor(
    private readonly repository: OnePayCollectionRepository,
    private readonly authority: OnePayCollectionAuthority,
    private readonly provider: OnePayProvider,
    private readonly callbacks: OnePayCallbackVerifier,
  ) {
    this.appId = provider.appId;
  }
  async checkout(
    paymentId: string,
    operationId: string,
  ): Promise<SandboxCollectionResult> {
    paymentId = validId(paymentId);
    operationId = validId(operationId);
    const principal = this.principal(
      await this.authority.admit('checkout', paymentId),
    );
    await this.ready();
    let reserved: Awaited<ReturnType<OnePayCollectionRepository['reserve']>>;
    try {
      reserved = await this.repository.reserve(
        principal,
        paymentId,
        operationId,
        this.appId,
      );
    } catch (error) {
      if (error instanceof CollectionConflict) throw error;
      throw new CollectionUnavailable();
    }
    const original = reserved.attempt;
    if (!reserved.fresh) return this.disclose(principal, original);
    // The durable reservation is confirmed before customer resolution or any
    // external call. An interrupted reservation is never dispatched on retry.
    try {
      const customer = await this.authority.customer(principal, original);
      await this.ready();
      await this.authority.check(principal, 'dispatch', original);
      const result = await this.provider.checkout(
        original.id,
        original.grossMinor,
        customer,
      );
      if (result.kind === 'pending')
        return this.disclose(
          principal,
          await this.repository.pending(principal, original),
        );
      const { transactionId, url } = result;
      const saved = await this.repository.acknowledged(
        principal,
        original,
        transactionId,
      );
      // Checkout URL is disclosed once, never persisted/logged. A lost response
      // recovers this original attempt via lookup/status, not another checkout.
      return this.disclose(principal, saved, url);
    } catch (error) {
      // Do not compensate a potentially committed ACK/receipt or re-send create.
      if (error instanceof CollectionConflict) throw error;
      throw new CollectionUnavailable();
    }
  }
  async lookup(operationId: string): Promise<SandboxCollectionResult | null> {
    operationId = validId(operationId);
    const principal = this.principal(
      await this.authority.admit('lookup', operationId),
    );
    const attempt = await this.repository.byOperation(
      principal.scope,
      operationId,
    );
    await this.authority.disclose(principal, attempt);
    return attempt ? this.result(attempt) : null;
  }
  async reconcile(
    operationId: string,
  ): Promise<SandboxCollectionResult | null> {
    operationId = validId(operationId);
    const principal = this.principal(
      await this.authority.admit('reconcile', operationId),
    );
    const attempt = await this.repository.byOperation(
      principal.scope,
      operationId,
    );
    if (!attempt) {
      await this.authority.disclose(principal, null);
      return null;
    }
    return this.reconcileAttempt(principal, attempt);
  }
  async receiveCallback(
    raw: Uint8Array,
    headers: Readonly<Record<string, string>>,
  ): Promise<SandboxCollectionResult | null> {
    if (raw.byteLength > 4096) throw new CollectionUnavailable();
    // No inferred v3 token header/HMAC. Runtime verifier always denies.
    const verified = await this.callbacks.verify(
      Uint8Array.from(raw),
      Object.freeze({ ...headers }),
    );
    if (
      verified.appId !== this.appId ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(verified.transactionId)
    )
      throw new CollectionUnavailable();
    const attempt = await this.repository.byProvider(
      verified.appId,
      verified.transactionId,
    );
    if (!attempt) return null; // Never bind a missing transaction from callback additional_data.
    const principal = this.principal(await this.authority.recovery(attempt));
    return this.reconcileAttempt(principal, attempt);
  }
  private async reconcileAttempt(
    principal: CollectionPrincipal,
    attempt: OnePaySandboxAttempt,
  ): Promise<SandboxCollectionResult> {
    if (attempt.ownerScope !== principal.scope || attempt.appId !== this.appId)
      throw new CollectionUnavailable();
    await this.ready();
    await this.authority.check(principal, 'dispatch', attempt);
    if (!attempt.providerTransactionId)
      return this.disclose(
        principal,
        await this.repository.pending(principal, attempt),
      );
    const proof = await this.provider.status(attempt.providerTransactionId);
    if (proof.kind === 'pending')
      return this.disclose(
        principal,
        await this.repository.pending(principal, attempt),
      );
    if (
      proof.transactionId !== attempt.providerTransactionId ||
      proof.grossMinor !== attempt.grossMinor ||
      proof.currency !== attempt.currency
    ) {
      return this.disclose(
        principal,
        await this.repository.pending(principal, attempt, true),
      );
    }
    return this.disclose(
      principal,
      await this.repository.collected(principal, attempt, proof),
    );
  }
  private async ready() {
    if (!this.provider.enabled || this.provider.appId !== this.appId)
      throw new CollectionUnavailable();
    await this.authority.approveSandboxApp(this.appId);
  }
  private principal(principal: CollectionPrincipal): CollectionPrincipal {
    if (!principal || !scopeValid(principal.scope))
      throw new CollectionUnavailable();
    return Object.freeze({ scope: principal.scope });
  }
  private async disclose(
    principal: CollectionPrincipal,
    attempt: OnePaySandboxAttempt,
    checkoutUrl?: string,
  ) {
    await this.authority.disclose(principal, attempt);
    return this.result(attempt, checkoutUrl);
  }
  private result(
    attempt: OnePaySandboxAttempt,
    checkoutUrl?: string,
  ): SandboxCollectionResult {
    return {
      attemptId: attempt.id,
      paymentId: attempt.paymentId,
      environment: 'SANDBOX',
      state: attempt.state,
      reviewRequired: attempt.reviewRequired,
      ...(checkoutUrl ? { checkoutUrl } : {}),
    };
  }
}
