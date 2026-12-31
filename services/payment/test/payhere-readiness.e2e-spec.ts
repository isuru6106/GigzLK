import { describe, it, expect } from '@jest/globals';
import { PayHereCheckout } from '../src/payhere/payhere.provider';
import { environment, notification } from './payhere.fixture';
import {
  callbackPath,
  validateSandboxBindings,
} from './payhere-readiness.fixture';

// Synthetic credentials/signatures only. No provider/tunnel network calls.
const bindings = () => ({
  sandbox: 'true',
  returnUrl: 'https://browser.fixture.invalid/return',
  cancelUrl: 'https://browser.fixture.invalid/cancel',
  notifyUrl: 'https://callback.fixture.invalid' + callbackPath,
  approvedReturnOrigin: 'https://browser.fixture.invalid',
  approvedCancelOrigin: 'https://browser.fixture.invalid',
  approvedNotifyOrigin: 'https://callback.fixture.invalid',
});
describe('offline sandbox host preflight (not an installed ingress guard)', () => {
  it('accepts separately approved HTTPS browser and callback origins', () => {
    expect(() => validateSandboxBindings(bindings())).not.toThrow();
  });
  for (const patch of [
    { sandbox: 'false' },
    { returnUrl: 'https://foreign.fixture.invalid/return' },
    { cancelUrl: 'https://foreign.fixture.invalid/cancel' },
    { notifyUrl: 'https://foreign.fixture.invalid' + callbackPath },
    { notifyUrl: 'http://callback.fixture.invalid' + callbackPath },
    { notifyUrl: bindings().notifyUrl + '?' },
    { notifyUrl: bindings().notifyUrl + '?secret=synthetic' },
    { notifyUrl: bindings().notifyUrl + '/' },
    { notifyUrl: bindings().notifyUrl.replace('notify', '%6eotify') },
    { notifyUrl: bindings().notifyUrl + '#' },
    {
      notifyUrl:
        'https://user:synthetic@callback.fixture.invalid' + callbackPath,
    },
    { notifyUrl: 'https://callback.fixture.invalid:444' + callbackPath },
    { approvedNotifyOrigin: 'https://callback.fixture.invalid/path' },
  ])
    it('rejects a changed host/path/profile without echoing input', () => {
      expect(() =>
        validateSandboxBindings({ ...bindings(), ...patch }),
      ).toThrow('SANDBOX_BINDING_REJECTED');
    });
});
describe('synthetic callback authentication independent of browser return', () => {
  const order = 'PH' + 'D'.repeat(24),
    type = 'application/x-www-form-urlencoded';
  for (const status of ['2', '0', '-1', '-2', '-3'])
    it('verifies status ' + status + ' without making a funding claim', () => {
      const provider = new PayHereCheckout(environment());
      const proof = provider.verify(notification(order, status), type);
      expect(proof.status).toBe(status);
      expect(proof.amountMinor).toBe(10001n);
      expect(
        provider.verify(notification(order, status), type).fingerprint,
      ).toBe(proof.fingerprint);
    });
  for (const mutate of [
    (p: URLSearchParams) => p.delete('md5sig'),
    (p: URLSearchParams) => p.set('md5sig', '0'.repeat(32)),
    (p: URLSearchParams) => p.set('payhere_amount', '100.02'),
    (p: URLSearchParams) => p.set('payhere_currency', 'USD'),
    (p: URLSearchParams) => p.set('order_id', 'PH' + 'E'.repeat(24)),
    (p: URLSearchParams) => p.set('merchant_id', '7654321'),
  ])
    it('rejects missing/invalid or tampered proof', () => {
      const p = new URLSearchParams(notification(order).toString());
      mutate(p);
      expect(() =>
        new PayHereCheckout(environment()).verify(
          Buffer.from(p.toString()),
          type,
        ),
      ).toThrow('COLLECTION_CONFLICT');
    });
});
