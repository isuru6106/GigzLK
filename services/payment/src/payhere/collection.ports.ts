import { Injectable } from '@nestjs/common';
import type { PayHereAttempt, Payment } from '../generated/prisma/client';
import { CollectionUnavailable, type CheckoutBuyer } from './payhere.provider';
export type CollectionPrincipal = Readonly<{ scope: string }>;
export type CollectionStage =
  'operation-lock' | 'payment-lock' | 'record' | 'disclosure';
export function validId(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)
  )
    throw new CollectionUnavailable();
  return value;
}
@Injectable()
export class PayHereCollectionAuthority {
  admit(
    _action: 'checkout' | 'lookup' | 'reconcile',
    _resource: string,
  ): Promise<CollectionPrincipal> {
    void _action;
    void _resource;
    return Promise.reject(new CollectionUnavailable());
  }
  check(
    _p: CollectionPrincipal,
    _stage: CollectionStage,
    _resource: Payment | PayHereAttempt,
  ): Promise<void> {
    void _p;
    void _stage;
    void _resource;
    return Promise.reject(new CollectionUnavailable());
  }
  customer(_p: CollectionPrincipal, _payment: Payment): Promise<CheckoutBuyer> {
    void _p;
    void _payment;
    return Promise.reject(new CollectionUnavailable());
  }
  // Callback trust is independent of browser sessions and financial action grants.
  // Implementations must check the captured merchant/environment registration locally.
  callback(_attempt: PayHereAttempt): void {
    void _attempt;
    throw new CollectionUnavailable();
  }
}
