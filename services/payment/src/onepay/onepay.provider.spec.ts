import { createHash } from 'node:crypto';
import { describe, it, expect, jest } from '@jest/globals';
import {
  OnePayCallbackVerifier,
  OnePayCollectionAuthority,
} from './collection.ports';
import {
  decimalToMinor,
  minorToDecimal,
  OnePaySandboxProvider,
  readOnePaySandboxConfig,
  type OnePaySandboxConfig,
} from './onepay.provider';

const config: OnePaySandboxConfig = {
  appId: 'synthetic-app',
  appToken: 'synthetic-token',
  hashSalt: 'synthetic-salt',
  returnUrl: 'https://return.example.invalid/payment',
  checkoutOrigins: ['https://checkout.example.invalid'],
  timeoutMs: 1000,
  sandboxAppConfirmed: true,
  wireContractConfirmed: true,
};
const reference = '11111111-1111-4111-8111-111111111111';
const customer = {
  firstName: 'Sandbox',
  lastName: 'Fixture',
  phone: '+94770000000',
  email: 'fixture@example.invalid',
};
const json = (value: unknown, status = 200) => Response.json(value, { status });
const created = () =>
  json({
    status: 200,
    data: {
      ipg_transaction_id: 'txn_fixture',
      gateway: { redirect_url: 'https://checkout.example.invalid/session' },
    },
  });

describe('OnePay sandbox adapter with synthetic HTTP only', () => {
  it('is disabled by default and refuses live or incomplete configuration', async () => {
    expect(readOnePaySandboxConfig({})).toBeUndefined();
    expect(() =>
      readOnePaySandboxConfig({
        ONEPAY_SANDBOX_ENABLED: 'true',
        ONEPAY_MODE: 'live',
      }),
    ).toThrow();
    const send = jest.fn<typeof fetch>().mockResolvedValue(created());
    for (const settings of [
      undefined,
      { ...config, sandboxAppConfirmed: false },
      { ...config, wireContractConfirmed: false },
    ]) {
      const provider = new OnePaySandboxProvider(settings, send);
      expect(await provider.checkout(reference, 10000n, customer)).toEqual({
        kind: 'pending',
      });
      expect(await provider.status('txn_fixture')).toEqual({ kind: 'pending' });
    }
    expect(send).not.toHaveBeenCalled();
  });
  it('formats minor units exactly and rejects rounding, exponent and unsafe amounts', () => {
    expect(minorToDecimal(1n)).toBe('0.01');
    expect(minorToDecimal(12345n)).toBe('123.45');
    expect(decimalToMinor('123.4')).toBe(12340n);
    expect(decimalToMinor('90071992547409.91')).toBe(9007199254740991n);
    for (const value of [
      '0',
      '-1',
      '1.001',
      '1e2',
      '01.00',
      'NaN',
      '90071992547409.92',
    ])
      expect(() => decimalToMinor(value)).toThrow();
  });
  it('signs the exact server-derived decimal and sends only server credentials to the fixed HTTPS API', async () => {
    const send = jest.fn<typeof fetch>().mockResolvedValue(created());
    const provider = new OnePaySandboxProvider(config, send);
    expect((await provider.checkout(reference, 12345n, customer)).kind).toBe(
      'ready',
    );
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('https://api.onepay.lk/v3/checkout/link/');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      config.appToken,
    );
    const raw = init?.body as string;
    expect(raw).toContain('"amount":123.45');
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(body.reference).toBe(reference);
    expect(body.currency).toBe('LKR');
    expect(body.hash).toBe(
      createHash('sha256')
        .update('synthetic-appLKR123.45synthetic-salt')
        .digest('hex'),
    );
    expect(body).not.toHaveProperty('app_token');
    expect(body).not.toHaveProperty('hash_salt');
    expect(raw).not.toMatch(/card_no|cvv|card_number/);
  });
  it('does not convert large minor amounts to floating-point values on the wire or when reading status', async () => {
    const send = jest.fn<typeof fetch>().mockResolvedValue(created());
    await new OnePaySandboxProvider(config, send).checkout(
      reference,
      9007199254740991n,
      customer,
    );
    expect(send.mock.calls[0][1]?.body).toContain('"amount":90071992547409.91');
    const provider = new OnePaySandboxProvider(config, () =>
      Promise.resolve(
        new Response(
          '{"status":true,"ipg_transaction_id":"txn_fixture","currency":"LKR","amount":90071992547409.91}',
          { headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    expect(await provider.status('txn_fixture')).toMatchObject({
      kind: 'paid',
      grossMinor: 9007199254740991n,
    });
  });
  it('queries status server-side and accepts only matching transaction, app, currency and exact amount syntax', async () => {
    const valid = {
      status: true,
      ipg_transaction_id: 'txn_fixture',
      currency: 'LKR',
      amount: '100.00',
      app_id: config.appId,
    };
    const send = jest.fn<typeof fetch>().mockResolvedValue(json(valid));
    expect(
      await new OnePaySandboxProvider(config, send).status('txn_fixture'),
    ).toMatchObject({ kind: 'paid', grossMinor: 10000n });
    expect(JSON.parse(send.mock.calls[0][1]?.body as string)).toEqual({
      app_id: config.appId,
      onepay_transaction_id: 'txn_fixture',
    });
    for (const change of [
      { status: false },
      { ipg_transaction_id: 'other' },
      { app_id: 'other' },
      { currency: 'USD' },
      { amount: '100.001' },
    ]) {
      expect(
        await new OnePaySandboxProvider(config, () =>
          Promise.resolve(json({ ...valid, ...change })),
        ).status('txn_fixture'),
      ).toEqual({ kind: 'pending' });
    }
    expect(
      await new OnePaySandboxProvider(config, () =>
        Promise.resolve(json({ status: 200, data: valid })),
      ).status('txn_fixture'),
    ).toMatchObject({ kind: 'paid' });
  });
  it('rejects unapproved checkout origins and incomplete provider acknowledgement', async () => {
    for (const data of [
      { gateway: { redirect_url: 'https://checkout.example.invalid/session' } },
      {
        ipg_transaction_id: 'txn_fixture',
        gateway: { redirect_url: 'https://attacker.example.invalid/session' },
      },
      {
        ipg_transaction_id: 'txn_fixture',
        gateway: { redirect_url: 'http://checkout.example.invalid/session' },
      },
    ]) {
      expect(
        await new OnePaySandboxProvider(config, () =>
          Promise.resolve(json({ status: 200, data })),
        ).checkout(reference, 100n, customer),
      ).toEqual({ kind: 'pending' });
    }
  });
  it('rejects duplicate JSON keys, invalid UTF-8, excess response size, redirects and non-JSON', async () => {
    const responses = [
      () =>
        new Response('{"status":true,"status":false}', {
          headers: { 'Content-Type': 'application/json' },
        }),
      () =>
        new Response(new Uint8Array([255]), {
          headers: { 'Content-Type': 'application/json' },
        }),
      () =>
        new Response(' '.repeat(16385), {
          headers: { 'Content-Type': 'application/json' },
        }),
      () => new Response('{}'),
      () => {
        const r = created();
        Object.defineProperty(r, 'redirected', { value: true });
        return r;
      },
      () => json({}, 503),
    ];
    for (const response of responses)
      expect(
        await new OnePaySandboxProvider(config, () =>
          Promise.resolve(response()),
        ).status('txn_fixture'),
      ).toEqual({ kind: 'pending' });
  });
  it.each(['connect', 'body'])(
    'bounds %s timeout without retries or late success',
    async (stage) => {
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let signal: AbortSignal | undefined;
      const send = jest
        .fn<typeof fetch>()
        .mockImplementation(async (_url, init) => {
          signal = init?.signal ?? undefined;
          if (stage === 'connect') {
            await waiting;
            return created();
          }
          return new Response(
            new ReadableStream<Uint8Array>({
              async start(stream) {
                await waiting;
                try {
                  stream.enqueue(new TextEncoder().encode('{}'));
                  stream.close();
                } catch {
                  /* aborted */
                }
              },
            }),
            { headers: { 'Content-Type': 'application/json' } },
          );
        });
      const provider = new OnePaySandboxProvider(
        { ...config, timeoutMs: 10 },
        send,
      );
      expect(await provider.checkout(reference, 100n, customer)).toEqual({
        kind: 'pending',
      });
      expect(signal?.aborted).toBe(true);
      finish();
      expect(send).toHaveBeenCalledTimes(1);
    },
  );
  it('never treats callback bytes, browser returns or v4 headers as approved v3 proof', async () => {
    await expect(
      new OnePayCallbackVerifier().verify(
        new TextEncoder().encode('{"status":1}'),
        { 'OnePay-Signature': 'untrusted' },
      ),
    ).rejects.toThrow();
    const auth = new OnePayCollectionAuthority();
    await expect(auth.admit('checkout', reference)).rejects.toThrow();
    await expect(auth.approveSandboxApp(config.appId)).rejects.toThrow();
  });
});
