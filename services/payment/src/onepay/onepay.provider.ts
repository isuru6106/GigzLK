import { createHash } from 'node:crypto';
import {
  findNodeAtLocation,
  parseTree,
  visit,
  type ParseError,
} from 'jsonc-parser';
import type {
  CheckoutCustomer,
  CheckoutOutcome,
  OnePayProvider,
  StatusOutcome,
} from './collection.ports';

export interface OnePaySandboxConfig {
  appId: string;
  appToken: string;
  hashSalt: string;
  returnUrl: string;
  checkoutOrigins: readonly string[];
  timeoutMs: number;
  sandboxAppConfirmed: boolean;
  wireContractConfirmed: boolean;
}
function https(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw Error('Invalid OnePay HTTPS configuration');
  return url;
}
export function readOnePaySandboxConfig(
  env: NodeJS.ProcessEnv = process.env,
): OnePaySandboxConfig | undefined {
  if (env.ONEPAY_SANDBOX_ENABLED !== 'true') return undefined;
  if (env.ONEPAY_MODE !== 'sandbox')
    throw Error('Only OnePay sandbox mode is implemented');
  const appId = env.ONEPAY_APP_ID ?? '',
    appToken = env.ONEPAY_APP_TOKEN ?? '',
    hashSalt = env.ONEPAY_HASH_SALT ?? '';
  if (
    ![appId, appToken, hashSalt].every((v) =>
      /^[\x21-\x7e]{1,4096}$/.test(v),
    ) ||
    appId.length > 200
  )
    throw Error('Incomplete OnePay sandbox configuration');
  const returnUrl = https(env.ONEPAY_RETURN_URL ?? '').href;
  const checkoutOrigins = (env.ONEPAY_CHECKOUT_ORIGINS ?? '')
    .split(',')
    .filter(Boolean)
    .map((value) => {
      const parsed = https(value);
      if (parsed.origin !== value)
        throw Error('OnePay checkout allowlist must contain exact origins');
      return parsed.origin;
    });
  const timeoutMs = Number(env.ONEPAY_TIMEOUT_MS ?? '15000');
  if (
    !checkoutOrigins.length ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 30000
  )
    throw Error('Invalid OnePay sandbox limits');
  return Object.freeze({
    appId,
    appToken,
    hashSalt,
    returnUrl,
    checkoutOrigins: Object.freeze(checkoutOrigins),
    timeoutMs,
    sandboxAppConfirmed: env.ONEPAY_SANDBOX_APP_CONFIRMED === 'true',
    wireContractConfirmed: env.ONEPAY_V3_WIRE_CONFIRMED === 'true',
  });
}
export function minorToDecimal(minor: bigint): string {
  if (minor < 1n || minor > BigInt(Number.MAX_SAFE_INTEGER))
    throw Error('Invalid collection amount');
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, '0')}`;
}
export function decimalToMinor(value: string): bigint {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw Error('Invalid provider amount');
  const result =
    BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  minorToDecimal(result);
  return result;
}
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid provider response');
  return value as Record<string, unknown>;
};
const transactionId = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw Error('Invalid provider reference');
  return value;
};

// Explicit construction only. No runtime provider registration or live switch.
// Both confirmation flags require out-of-band review; default config cannot send.
export class OnePaySandboxProvider implements OnePayProvider {
  readonly appId: string;
  readonly enabled: boolean;
  private readonly settings: OnePaySandboxConfig | undefined;
  constructor(
    config?: OnePaySandboxConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.settings = config
      ? Object.freeze({
          ...config,
          checkoutOrigins: Object.freeze([...config.checkoutOrigins]),
        })
      : undefined;
    this.appId = config?.appId ?? 'unconfigured';
    this.enabled =
      config?.sandboxAppConfirmed === true &&
      config.wireContractConfirmed === true;
  }
  async checkout(
    reference: string,
    amountMinor: bigint,
    customer: CheckoutCustomer,
  ): Promise<CheckoutOutcome> {
    if (!this.enabled || !this.settings) return { kind: 'pending' };
    return this.bounded(async (signal) => {
      const c = this.settings!,
        amount = minorToDecimal(amountMinor);
      if (
        !/^[0-9a-f-]{36}$/i.test(reference) ||
        ![customer.firstName, customer.lastName].every(
          (v) =>
            typeof v === 'string' && v.trim().length > 0 && v.length <= 100,
        ) ||
        !/^\+[1-9]\d{7,14}$/.test(customer.phone) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) ||
        customer.email.length > 254
      )
        throw Error('Invalid trusted customer');
      const hash = createHash('sha256')
        .update(c.appId + 'LKR' + amount + c.hashSalt)
        .digest('hex');
      const rest = JSON.stringify({
        app_id: c.appId,
        currency: 'LKR',
        reference,
        hash,
        customer_first_name: customer.firstName,
        customer_last_name: customer.lastName,
        customer_phone_number: customer.phone,
        customer_email: customer.email,
        transaction_redirect_url: c.returnUrl,
      });
      // Exact decimal NUMBER on the wire, without converting minor units to floats.
      const source = `{"amount":${amount},${rest.slice(1)}`;
      const { value } = await this.request(
        '/v3/checkout/link/',
        source,
        signal,
      );
      if (value.status !== 200) throw Error('Unconfirmed checkout');
      const data = object(value.data),
        gateway = object(data.gateway);
      const id = transactionId(data.ipg_transaction_id),
        url = https(String(gateway.redirect_url));
      if (!c.checkoutOrigins.includes(url.origin))
        throw Error('Unapproved checkout origin');
      return { kind: 'ready', transactionId: id, url: url.href };
    });
  }
  async status(id: string): Promise<StatusOutcome> {
    if (!this.enabled || !this.settings) return { kind: 'pending' };
    return this.bounded(async (signal) => {
      transactionId(id);
      const { value, source } = await this.request(
        '/v3/transaction/status/',
        JSON.stringify({ app_id: this.appId, onepay_transaction_id: id }),
        signal,
      );
      const nested = value.status === 200;
      const data = nested ? object(value.data) : value;
      if (
        data.status !== true ||
        transactionId(data.ipg_transaction_id) !== id ||
        data.currency !== 'LKR' ||
        (data.app_id !== undefined && data.app_id !== this.appId)
      )
        throw Error('Unconfirmed payment');
      const errors: ParseError[] = [],
        tree = parseTree(source, errors);
      const node =
        tree &&
        findNodeAtLocation(tree, nested ? ['data', 'amount'] : ['amount']);
      if (!node || errors.length) throw Error('Missing exact amount');
      const amount =
        node.type === 'string'
          ? (node.value as string)
          : source.slice(node.offset, node.offset + node.length);
      return {
        kind: 'paid',
        transactionId: id,
        grossMinor: decimalToMinor(amount),
        currency: 'LKR',
      };
    });
  }
  private async bounded<T extends CheckoutOutcome | StatusOutcome>(
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | { kind: 'pending' }> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<{ kind: 'pending' }>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ kind: 'pending' });
        }, this.settings!.timeoutMs);
      });
      return await Promise.race([work(controller.signal), deadline]);
    } catch {
      return { kind: 'pending' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  private async request(
    path: string,
    body: string,
    signal: AbortSignal,
  ): Promise<{ value: Record<string, unknown>; source: string }> {
    const response = await this.fetcher('https://api.onepay.lk' + path, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        Authorization: this.settings!.appToken,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    });
    if (
      response.status !== 200 ||
      response.redirected ||
      !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
        response.headers.get('content-type') ?? '',
      )
    ) {
      void response.body?.cancel().catch(() => {});
      throw Error('Unconfirmed provider response');
    }
    const reader = response.body?.getReader();
    if (!reader) throw Error('Missing provider response');
    const abort = () => {
      void reader.cancel().catch(() => {});
    };
    signal.addEventListener('abort', abort, { once: true });
    const parts: Uint8Array[] = [];
    let count = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const part = await reader.read();
        if (part.done) break;
        count += part.value.byteLength;
        if (count > 16384) throw Error('Oversized provider response');
        parts.push(part.value);
      }
      signal.throwIfAborted();
      const source = new TextDecoder('utf-8', { fatal: true }).decode(
        Buffer.concat(parts),
      );
      const keys: Set<string>[] = [];
      visit(
        source,
        {
          onObjectBegin() {
            keys.push(new Set());
          },
          onObjectProperty(key) {
            const current = keys.at(-1);
            if (!current || current.has(key))
              throw Error('Duplicate provider field');
            current.add(key);
          },
          onObjectEnd() {
            keys.pop();
          },
          onError() {
            throw Error('Invalid provider JSON');
          },
        },
        { disallowComments: true, allowTrailingComma: false },
      );
      return { value: object(JSON.parse(source)), source };
    } finally {
      signal.removeEventListener('abort', abort);
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
