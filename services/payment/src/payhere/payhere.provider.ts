import { createHash, timingSafeEqual } from 'node:crypto';
import { runtimeBoundary } from '../runtime-boundary';

export class CollectionUnavailable extends Error {
  constructor() {
    super('COLLECTION_UNAVAILABLE');
  }
}
export class CollectionConflict extends Error {
  constructor() {
    super('COLLECTION_CONFLICT');
  }
}
const md5 = (text: string) =>
  createHash('md5').update(text, 'utf8').digest('hex').toUpperCase();
export const checkoutHash = (
  merchant: string,
  order: string,
  amount: string,
  currency: string,
  secret: string,
) => md5(merchant + order + amount + currency + md5(secret));
export const notifyHash = (
  merchant: string,
  order: string,
  amount: string,
  currency: string,
  status: string,
  secret: string,
) => md5(merchant + order + amount + currency + status + md5(secret));
export function minorToDecimal(minor: bigint): string {
  if (minor < 1n || minor > 9223372036854775807n)
    throw new CollectionConflict();
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, '0')}`;
}
export function decimalToMinor(text: string): bigint {
  if (!/^(?:0|[1-9][0-9]{0,16})\.[0-9]{2}$/.test(text))
    throw new CollectionConflict();
  const [whole, fraction] = text.split('.');
  const minor = BigInt(whole) * 100n + BigInt(fraction);
  minorToDecimal(minor);
  return minor;
}
export interface CheckoutBuyer {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  items: string;
}
export function buyerFields(input: CheckoutBuyer): Readonly<CheckoutBuyer> {
  const keys = [
    'first_name',
    'last_name',
    'email',
    'phone',
    'address',
    'city',
    'country',
    'items',
  ];
  if (
    !input ||
    Object.keys(input).sort().join() !== keys.sort().join() ||
    !Object.values(input).every(
      (v) =>
        typeof v === 'string' &&
        v.length >= 1 &&
        v.length <= 255 &&
        /^[\x20-\x7e]+$/.test(v) &&
        v === v.trim() &&
        !/[<>]/.test(v),
    ) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email) ||
    !/^\+?[0-9 ()-]{7,25}$/.test(input.phone)
  )
    throw new CollectionConflict();
  return Object.freeze({ ...input });
}
export interface PayHereConfiguration {
  merchantId: string;
  sandbox: boolean;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
}
export type VerifiedNotify = Readonly<{
  merchantId: string;
  orderId: string;
  paymentId: string;
  amount: string;
  amountMinor: bigint;
  currency: 'LKR';
  status: '2' | '0' | '-1' | '-2' | '-3';
  fingerprint: string;
}>;
export const checkoutDestination = (sandbox: boolean) =>
  sandbox
    ? 'https://sandbox.payhere.lk/pay/checkout'
    : 'https://www.payhere.lk/pay/checkout';
export class PayHereCheckout {
  readonly configuration: Readonly<PayHereConfiguration>;
  private readonly secret: string;
  private readonly pinned: Readonly<Record<string, string | undefined>>;
  private readonly verified = new WeakSet<object>();
  private readonly env: NodeJS.ProcessEnv;
  constructor(env: NodeJS.ProcessEnv) {
    this.env = env;
    const names = [
      'PAYHERE_MERCHANT_ID',
      'PAYHERE_MERCHANT_SECRET',
      'PAYHERE_SANDBOX',
      'PAYHERE_RETURN_URL',
      'PAYHERE_CANCEL_URL',
      'PAYHERE_NOTIFY_URL',
      'PAYMENT_RUNTIME_PROFILE',
      'CORE_SPINE_RUNTIME_PROFILE',
      'NODE_ENV',
    ];
    const get = (name: string) => {
      const value = env[name];
      if (
        !value ||
        value !== value.trim() ||
        Array.from(value).some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
        )
      )
        throw new CollectionUnavailable();
      return value;
    };
    const sandbox = get('PAYHERE_SANDBOX');
    if (sandbox !== 'true' && sandbox !== 'false')
      throw new CollectionUnavailable();
    const merchantId = get('PAYHERE_MERCHANT_ID');
    if (!/^[0-9]{5,20}$/.test(merchantId)) throw new CollectionUnavailable();
    this.secret = get('PAYHERE_MERCHANT_SECRET');
    if (this.secret.length > 512) throw new CollectionUnavailable();
    const url = (name: string) => {
      const value = get(name),
        u = new URL(value);
      if (
        u.protocol !== 'https:' ||
        !u.hostname ||
        u.username ||
        u.password ||
        u.hash ||
        value.length > 1000
      )
        throw new CollectionUnavailable();
      return value;
    };
    this.configuration = Object.freeze({
      merchantId,
      sandbox: sandbox === 'true',
      returnUrl: url('PAYHERE_RETURN_URL'),
      cancelUrl: url('PAYHERE_CANCEL_URL'),
      notifyUrl: url('PAYHERE_NOTIFY_URL'),
    });
    if (
      new Set([
        this.configuration.returnUrl,
        this.configuration.cancelUrl,
        this.configuration.notifyUrl,
      ]).size !== 3
    )
      throw new CollectionUnavailable();
    this.pinned = Object.freeze(
      Object.fromEntries(names.map((n) => [n, env[n]])),
    );
  }
  // Both local profiles AND independent authority are required. Configuration
  // permits isolated live hash vectors but never live runtime checkout/callbacks.
  current(): void {
    if (
      runtimeBoundary(this.env).profile !== 'REVIEWED_NON_PRODUCTION' ||
      this.env.CORE_SPINE_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION' ||
      !this.configuration.sandbox ||
      Object.keys(this.pinned).some((n) => this.env[n] !== this.pinned[n])
    )
      throw new CollectionUnavailable();
  }
  checkout(order: string, minor: bigint, customer: CheckoutBuyer) {
    this.current();
    if (!/^PH[A-F0-9]{24}$/.test(order)) throw new CollectionConflict();
    const buyer = buyerFields(customer),
      amount = minorToDecimal(minor),
      c = this.configuration;
    return Object.freeze({
      action: checkoutDestination(c.sandbox),
      method: 'POST' as const,
      fields: Object.freeze({
        merchant_id: c.merchantId,
        order_id: order,
        amount,
        currency: 'LKR' as const,
        return_url: c.returnUrl,
        cancel_url: c.cancelUrl,
        notify_url: c.notifyUrl,
        ...buyer,
        hash: checkoutHash(c.merchantId, order, amount, 'LKR', this.secret),
      }),
    });
  }
  verify(raw: Uint8Array, contentType: string): VerifiedNotify {
    this.current();
    if (
      !/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/i.test(
        contentType,
      ) ||
      raw.byteLength === 0 ||
      raw.byteLength > 8192
    )
      throw new CollectionConflict();
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    } catch {
      throw new CollectionConflict();
    }
    const fields = new Map<string, string>();
    for (const pair of text.split('&')) {
      const i = pair.indexOf('=');
      if (i < 1) throw new CollectionConflict();
      let key: string, value: string;
      try {
        key = decodeURIComponent(pair.slice(0, i).replace(/\+/g, ' '));
        value = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
      } catch {
        throw new CollectionConflict();
      }
      if (
        fields.has(key) ||
        !/^[a-z_0-9]{1,64}$/.test(key) ||
        value.length > 2048 ||
        Array.from(value).some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
        )
      )
        throw new CollectionConflict();
      fields.set(key, value);
    }
    const get = (name: string) => {
      const v = fields.get(name);
      if (v === undefined) throw new CollectionConflict();
      return v;
    };
    const merchant = get('merchant_id'),
      order = get('order_id'),
      amount = get('payhere_amount'),
      currency = get('payhere_currency'),
      status = get('status_code'),
      sig = get('md5sig'),
      paymentId = get('payment_id');
    if (
      !/^[A-Fa-f0-9]{32}$/.test(sig) ||
      merchant !== this.configuration.merchantId ||
      !/^PH[A-F0-9]{24}$/.test(order) ||
      currency !== 'LKR' ||
      !['2', '0', '-1', '-2', '-3'].includes(status) ||
      !/^[0-9]{1,64}$/.test(paymentId)
    )
      throw new CollectionConflict();
    const expected = notifyHash(
      merchant,
      order,
      amount,
      currency,
      status,
      this.secret,
    );
    if (
      !timingSafeEqual(
        Buffer.from(sig.toUpperCase(), 'ascii'),
        Buffer.from(expected, 'ascii'),
      )
    )
      throw new CollectionConflict();
    const result = Object.freeze({
      merchantId: merchant,
      orderId: order,
      paymentId,
      amount,
      amountMinor: decimalToMinor(amount),
      currency: 'LKR' as const,
      status: status as VerifiedNotify['status'],
      fingerprint: createHash('sha256')
        .update(
          JSON.stringify([
            merchant,
            order,
            amount,
            currency,
            status,
            paymentId,
          ]),
        )
        .digest('hex'),
    });
    this.verified.add(result);
    return result;
  }
  requireVerified(proof: VerifiedNotify): void {
    this.current();
    if (!this.verified.has(proof)) throw new CollectionUnavailable();
  }
}
