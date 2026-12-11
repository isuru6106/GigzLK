import { Injectable } from '@nestjs/common';
import type { OnePaySandboxAttempt } from '../generated/prisma/client';

export class CollectionUnavailable extends Error {
  constructor() {
    super('SANDBOX_COLLECTION_UNAVAILABLE');
  }
}
export class CollectionConflict extends Error {
  constructor() {
    super('SANDBOX_COLLECTION_CONFLICT');
  }
}
export interface CollectionPrincipal {
  readonly scope: string;
}
export interface CheckoutCustomer {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}
export interface TrustedPayment {
  id: string;
  assignmentId: string;
  grossMinor: bigint;
  currency: string;
}
export type CollectionStage =
  'operation-lock' | 'payment-lock' | 'dispatch' | 'record' | 'disclosure';

// No inbound identity, grant, accepted-terms or approved sandbox-app source is invented.
@Injectable()
export class OnePayCollectionAuthority {
  admit(
    _action: 'checkout' | 'lookup' | 'reconcile',
    _resource: string,
  ): Promise<CollectionPrincipal> {
    void _action;
    void _resource;
    return Promise.reject(new CollectionUnavailable());
  }
  check(
    _principal: CollectionPrincipal,
    _stage: CollectionStage,
    _resource: TrustedPayment | OnePaySandboxAttempt,
  ): Promise<void> {
    void _principal;
    void _stage;
    void _resource;
    return Promise.reject(new CollectionUnavailable());
  }
  customer(
    _principal: CollectionPrincipal,
    _payment: TrustedPayment,
  ): Promise<CheckoutCustomer> {
    void _principal;
    void _payment;
    return Promise.reject(new CollectionUnavailable());
  }
  approveSandboxApp(_appId: string): Promise<void> {
    void _appId;
    return Promise.reject(new CollectionUnavailable());
  }
  recovery(_attempt: OnePaySandboxAttempt): Promise<CollectionPrincipal> {
    void _attempt;
    return Promise.reject(new CollectionUnavailable());
  }
  disclose(
    _principal: CollectionPrincipal,
    _attempt: OnePaySandboxAttempt | null,
  ): Promise<void> {
    void _principal;
    void _attempt;
    return Promise.reject(new CollectionUnavailable());
  }
}

// Public v3 docs mention a callback token but do not specify its wire verification.
// Do not substitute v4 HMAC rules, a guessed header, or request-provided identity.
@Injectable()
export class OnePayCallbackVerifier {
  verify(
    _rawBody: Uint8Array,
    _headers: Readonly<Record<string, string>>,
  ): Promise<Readonly<{ appId: string; transactionId: string }>> {
    void _rawBody;
    void _headers;
    return Promise.reject(new CollectionUnavailable());
  }
}
export type CheckoutOutcome =
  { kind: 'ready'; transactionId: string; url: string } | { kind: 'pending' };
export type StatusOutcome =
  | { kind: 'paid'; transactionId: string; grossMinor: bigint; currency: 'LKR' }
  | { kind: 'pending' };
export interface OnePayProvider {
  readonly appId: string;
  readonly enabled: boolean;
  checkout(
    reference: string,
    amountMinor: bigint,
    customer: CheckoutCustomer,
  ): Promise<CheckoutOutcome>;
  status(transactionId: string): Promise<StatusOutcome>;
}
export function validId(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new CollectionConflict();
  return value.toLowerCase();
}
export function scopeValid(value: string): boolean {
  return typeof value === 'string' && /^[\x21-\x7e]{1,200}$/.test(value);
}
