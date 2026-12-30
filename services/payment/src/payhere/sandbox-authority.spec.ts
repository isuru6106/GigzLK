import { describe, it, expect, jest } from '@jest/globals';
import type { Payment, PayHereAttempt } from '../generated/prisma/client';
import { PayHereCheckout } from './payhere.provider';
import {
  PayHereCollectionAuthority,
  PayHereSandboxHostBindings,
  sandboxCollectionAuthority,
} from './collection.ports';
const testConfiguration = (): NodeJS.ProcessEnv => ({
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

const paymentId = '11111111-1111-4111-8111-111111111111';
const operationId = '22222222-2222-4222-8222-222222222222';
const fixtureEnv = (): NodeJS.ProcessEnv => ({
  ...testConfiguration(),
  PAYHERE_SANDBOX_TEST_AUTHORITY_ENABLED: 'true',
});
const payment = { id: paymentId } as Payment;
const attempt = {
  paymentId,
  operationId,
  ownerScope: 'fixture-owner',
  merchantId: '1234567',
  provider: 'PAYHERE',
  environment: 'SANDBOX',
} as PayHereAttempt;
// Synthetic local authority only; no production registration or caller resolution.
function fixtureHost() {
  const authority = {
    admit: jest.fn<PayHereCollectionAuthority['admit']>(() =>
      Promise.resolve({
        scope: 'fixture-owner',
      }),
    ),
    check: jest.fn<PayHereCollectionAuthority['check']>(() =>
      Promise.resolve(),
    ),
    customer: jest.fn<PayHereCollectionAuthority['customer']>(() =>
      Promise.resolve({
        first_name: 'Fixture',
        last_name: 'Buyer',
        email: 'fixture@example.invalid',
        phone: '+94770000000',
        address: 'Synthetic',
        city: 'Test',
        country: 'Sri Lanka',
        items: 'Fixture',
      }),
    ),
    callback: jest.fn<PayHereCollectionAuthority['callback']>(() => undefined),
  };
  return { authority, host: { forRequest: () => authority } };
}
describe('sandbox authority host wrapper (fixture grants only)', () => {
  it('stock defaults deny even when a host exists; absent host cannot enable', async () => {
    const env = testConfiguration(),
      f = fixtureHost();
    const denied = sandboxCollectionAuthority(
      env,
      new PayHereCheckout(env),
      f.host,
      {},
    );
    await expect(denied.admit('checkout', paymentId)).rejects.toThrow();
    expect(() => denied.callback(attempt)).toThrow();
    expect(f.authority.admit).not.toHaveBeenCalled();
    const enabled = fixtureEnv();
    expect(() =>
      sandboxCollectionAuthority(
        enabled,
        new PayHereCheckout(enabled),
        undefined,
        {},
      ),
    ).toThrow();
    expect(() =>
      sandboxCollectionAuthority(
        enabled,
        new PayHereCheckout(enabled),
        new PayHereSandboxHostBindings(),
        {},
      ),
    ).toThrow();
  });
  for (const value of [undefined, 'false', 'TRUE', '1', ''])
    it('rejects sandbox=' + String(value), () => {
      const env = { ...fixtureEnv(), PAYHERE_SANDBOX: value };
      expect(() =>
        sandboxCollectionAuthority(
          env,
          new PayHereCheckout(env),
          fixtureHost().host,
          {},
        ),
      ).toThrow();
    });
  for (const change of [
    { NODE_ENV: 'production' },
    { PAYMENT_RUNTIME_PROFILE: 'DISABLED' },
    { CORE_SPINE_RUNTIME_PROFILE: 'DISABLED' },
  ])
    it('rejects invalid environment/profile ' + JSON.stringify(change), () => {
      const env = { ...fixtureEnv(), ...change };
      expect(() =>
        sandboxCollectionAuthority(
          env,
          new PayHereCheckout(env),
          fixtureHost().host,
          {},
        ),
      ).toThrow();
    });
  it('permits bound fixture checkout/lookup and callback, never reconcile/foreign resource', async () => {
    const env = fixtureEnv(),
      f = fixtureHost();
    const a = sandboxCollectionAuthority(
      env,
      new PayHereCheckout(env),
      f.host,
      {},
    );
    const p = await a.admit('checkout', paymentId);
    // Collection service deliberately copies admitted principal fields.
    await a.check({ ...p }, 'payment-lock', payment);
    await a.check({ ...p }, 'record', attempt);
    await a.customer({ ...p }, payment);
    a.callback(attempt);
    await expect(
      a.check({ scope: 'foreign' }, 'record', attempt),
    ).rejects.toThrow();
    await expect(
      a.check(p, 'record', { ...attempt, paymentId: operationId }),
    ).rejects.toThrow();
    await expect(
      a.check(p, 'record', { ...attempt, ownerScope: 'foreign' }),
    ).rejects.toThrow();
    expect(() => a.callback({ ...attempt, environment: 'LIVE' })).toThrow();
    expect(() => a.callback({ ...attempt, merchantId: '7654321' })).toThrow();
    await expect(a.admit('reconcile', operationId)).rejects.toThrow();
    const lookup = sandboxCollectionAuthority(
      env,
      new PayHereCheckout(env),
      f.host,
      {},
    );
    await lookup.check(
      await lookup.admit('lookup', operationId),
      'disclosure',
      attempt,
    );
  });
  it('rechecks flags after a withheld grant and before subsequent callbacks', async () => {
    const env = fixtureEnv(),
      f = fixtureHost();
    let resume!: () => void;
    const held = new Promise<void>((resolve) => {
      resume = resolve;
    });
    f.authority.check.mockImplementation(async () => {
      await held;
    });
    const a = sandboxCollectionAuthority(
      env,
      new PayHereCheckout(env),
      f.host,
      {},
    );
    const p = await a.admit('checkout', paymentId);
    const pending = a.check(p, 'record', payment);
    env.PAYHERE_SANDBOX = 'false';
    resume();
    await expect(pending).rejects.toThrow();
    expect(() => a.callback(attempt)).toThrow();
  });
  it('revoked local grants and asynchronous callback assertions deny', async () => {
    const env = fixtureEnv(),
      f = fixtureHost();
    const a = sandboxCollectionAuthority(
      env,
      new PayHereCheckout(env),
      f.host,
      {},
    );
    const p = await a.admit('checkout', paymentId);
    f.authority.check.mockRejectedValue(new Error('fixture revoked'));
    await expect(a.check(p, 'record', payment)).rejects.toThrow();
    Object.defineProperty(f.authority, 'callback', {
      value: () => Promise.reject(new Error('fixture invalid async')),
    });
    expect(() => a.callback(attempt)).toThrow();
    await Promise.resolve();
  });
});
