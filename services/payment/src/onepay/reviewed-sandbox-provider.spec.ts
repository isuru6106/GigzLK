import { describe, expect, it, jest } from '@jest/globals';
import { createReviewedSandboxProvider } from './reviewed-sandbox-provider';

const settings = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'test',
  PAYMENT_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  ONEPAY_SANDBOX_ENABLED: 'true',
  ONEPAY_MODE: 'sandbox',
  ONEPAY_APP_ID: 'synthetic-app',
  ONEPAY_APP_TOKEN: 'synthetic-token',
  ONEPAY_HASH_SALT: 'synthetic-salt',
  ONEPAY_RETURN_URL: 'https://return.example.invalid/payment',
  ONEPAY_CHECKOUT_ORIGINS: 'https://checkout.example.invalid',
  ONEPAY_SANDBOX_APP_CONFIRMED: 'true',
  ONEPAY_V3_WIRE_CONFIRMED: 'true',
});
describe('Reviewed non-production OnePay provider composition; synthetic HTTP only', () => {
  it('default cannot send requests', async () => {
    const send = jest.fn<typeof fetch>();
    const p = createReviewedSandboxProvider({}, send);
    expect(p.enabled).toBe(false);
    expect(await p.status('synthetic-transaction')).toEqual({
      kind: 'pending',
    });
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    'PAYMENT_RUNTIME_PROFILE',
    'ONEPAY_MODE',
    'ONEPAY_APP_ID',
    'ONEPAY_APP_TOKEN',
    'ONEPAY_HASH_SALT',
    'ONEPAY_RETURN_URL',
    'ONEPAY_CHECKOUT_ORIGINS',
    'ONEPAY_SANDBOX_APP_CONFIRMED',
    'ONEPAY_V3_WIRE_CONFIRMED',
  ])('missing %s fails construction', (field) => {
    const env = settings();
    delete env[field];
    expect(() => createReviewedSandboxProvider(env)).toThrow();
  });
  it.each([
    { NODE_ENV: 'production' },
    { ONEPAY_MODE: 'production' },
    { ONEPAY_SANDBOX_ENABLED: 'yes' },
    { PAYMENT_RUNTIME_PROFILE: 'DISABLED' },
  ])('rejects conflicting controls %j', (change) => {
    expect(() =>
      createReviewedSandboxProvider({ ...settings(), ...change }),
    ).toThrow();
  });
  it('uses only documented known-transaction lookup and never invents creation recovery', async () => {
    const send = jest.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        status: 200,
        data: {
          status: true,
          ipg_transaction_id: 'txn_fixture',
          currency: 'LKR',
          amount: '100.00',
        },
      }),
    );
    const p = createReviewedSandboxProvider(settings(), send);
    expect(await p.status('txn_fixture')).toEqual({
      kind: 'paid',
      transactionId: 'txn_fixture',
      grossMinor: 10000n,
      currency: 'LKR',
    });
    expect(send.mock.calls[0][0]).toBe(
      'https://api.onepay.lk/v3/transaction/status/',
    );
    expect(send.mock.calls[0][1]?.body).toBe(
      JSON.stringify({
        app_id: 'synthetic-app',
        onepay_transaction_id: 'txn_fixture',
      }),
    );
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('uncertain network outcomes stay pending; changing controls prevents further access', async () => {
    const send = jest
      .fn<typeof fetch>()
      .mockRejectedValue(new Error('Synthetic lost response'));
    const env = settings(),
      p = createReviewedSandboxProvider(env, send);
    expect(await p.status('txn_fixture')).toEqual({ kind: 'pending' });
    env.ONEPAY_SANDBOX_ENABLED = 'false';
    await expect(p.status('txn_fixture')).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('production transition during an observation prevents a permissive result', async () => {
    const env = settings();
    const send = jest.fn<typeof fetch>().mockImplementation(() => {
      env.NODE_ENV = 'production';
      return Promise.resolve(
        Response.json({
          status: true,
          ipg_transaction_id: 'txn_fixture',
          currency: 'LKR',
          amount: '100.00',
        }),
      );
    });
    const p = createReviewedSandboxProvider(env, send);
    await expect(p.status('txn_fixture')).rejects.toThrow();
  });
});
