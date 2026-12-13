import { createHash } from 'node:crypto';
import {
  PayHereCollectionAuthority,
  type CollectionPrincipal,
  type CollectionStage,
} from '../src/payhere/collection.ports';
import type { Payment, PayHereAttempt } from '../src/generated/prisma/client';
import { CollectionUnavailable } from '../src/payhere/payhere.provider';
export const environment = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  PAYMENT_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  PAYHERE_MERCHANT_ID: '1234567',
  PAYHERE_MERCHANT_SECRET: 'fixture-secret',
  PAYHERE_SANDBOX: 'true',
  PAYHERE_RETURN_URL: 'https://fixture.invalid/return',
  PAYHERE_CANCEL_URL: 'https://fixture.invalid/cancel',
  PAYHERE_NOTIFY_URL: 'https://fixture.invalid/notify',
});
export class SyntheticCollectionAuthority extends PayHereCollectionAuthority {
  scope = 'synthetic:worker';
  denied: string | null = null;
  calls: string[] = [];
  override admit() {
    return Promise.resolve({ scope: this.scope });
  }
  override check(
    p: CollectionPrincipal,
    stage: CollectionStage,
    _resource: Payment | PayHereAttempt,
  ) {
    void _resource;
    this.calls.push(stage);
    if (p.scope !== this.scope || this.denied === stage)
      return Promise.reject(new CollectionUnavailable());
    return Promise.resolve();
  }
  override customer() {
    return Promise.resolve({
      first_name: 'Test',
      last_name: 'Buyer',
      email: 'fixture@example.invalid',
      phone: '+94770000000',
      address: 'Synthetic street',
      city: 'Test City',
      country: 'Sri Lanka',
      items: 'Synthetic work',
    });
  }
  override callback() {
    if (this.denied === 'callback') throw new CollectionUnavailable();
  }
}
// Independent test-only signer, never importing the implementation's hash helper.
export function notification(
  order: string,
  status = '2',
  amount = '100.01',
  paymentId = BigInt(
    '0x' + createHash('sha256').update(order).digest('hex').slice(0, 12),
  ).toString(),
  overrides: Record<string, string> = {},
) {
  const md5 = (s: string) =>
    createHash('md5').update(s).digest('hex').toUpperCase();
  const fields = {
    merchant_id: '1234567',
    order_id: order,
    payment_id: paymentId,
    payhere_amount: amount,
    payhere_currency: 'LKR',
    status_code: status,
    ...overrides,
  };
  return Buffer.from(
    new URLSearchParams({
      ...fields,
      md5sig: md5(
        fields.merchant_id +
          fields.order_id +
          fields.payhere_amount +
          fields.payhere_currency +
          fields.status_code +
          md5('fixture-secret'),
      ),
    }).toString(),
  );
}
