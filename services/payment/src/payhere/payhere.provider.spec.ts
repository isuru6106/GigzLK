import { describe, it, expect } from '@jest/globals';
import {
  PayHereCheckout,
  checkoutHash,
  notifyHash,
  minorToDecimal,
  decimalToMinor,
  checkoutDestination,
  CollectionConflict,
} from './payhere.provider';
export function testConfiguration(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    PAYMENT_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
    CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
    PAYHERE_MERCHANT_ID: '1234567',
    PAYHERE_MERCHANT_SECRET: 'fixture-secret',
    PAYHERE_SANDBOX: 'true',
    PAYHERE_RETURN_URL: 'https://fixture.invalid/return',
    PAYHERE_CANCEL_URL: 'https://fixture.invalid/cancel',
    PAYHERE_NOTIFY_URL: 'https://fixture.invalid/notify',
  };
}
const order = 'PH0123456789ABCDEF01234567';
const buyer = {
  first_name: 'Test',
  last_name: 'Buyer',
  email: 'fixture@example.invalid',
  phone: '+94770000000',
  address: 'Synthetic street',
  city: 'Test City',
  country: 'Sri Lanka',
  items: 'Synthetic work',
};
function fixedBody() {
  return new URLSearchParams({
    merchant_id: '1234567',
    order_id: order,
    payment_id: '320025071278',
    payhere_amount: '123.45',
    payhere_currency: 'LKR',
    status_code: '2',
    md5sig: '00C0362F9FC72CEFD78465C070FC75B6',
  }).toString();
}
describe('PayHere documented wire and default-denying configuration', () => {
  it('matches independent fixed checkout and notify MD5 vectors', () => {
    // Literal outputs from a standalone crypto reference script; no adapter helper used to derive expected values.
    expect(
      checkoutHash('1234567', order, '123.45', 'LKR', 'fixture-secret'),
    ).toBe('5B8DE1E14D4F4A43BCFA569ADD6AA9B8');
    expect(
      notifyHash('1234567', order, '123.45', 'LKR', '2', 'fixture-secret'),
    ).toBe('00C0362F9FC72CEFD78465C070FC75B6');
  });
  it('formats exact big integer minor units without floating point', () => {
    expect(minorToDecimal(12345n)).toBe('123.45');
    expect(minorToDecimal(1n)).toBe('0.01');
    expect(decimalToMinor('92233720368547758.07')).toBe(9223372036854775807n);
  });
  for (const value of [
    '1',
    '1.0',
    '01.00',
    '1e2',
    '-1.00',
    '0.00',
    '123.450',
    'NaN',
  ])
    it('rejects ambiguous amount ' + value, () =>
      expect(() => decimalToMinor(value)).toThrow(),
    );
  it('requires every current Checkout field and never returns the secret or its inner digest', () => {
    const p = new PayHereCheckout(testConfiguration()),
      result = p.checkout(order, 12345n, buyer);
    expect(result.action).toBe(checkoutDestination(true));
    expect(result.fields).toEqual({
      merchant_id: '1234567',
      order_id: order,
      amount: '123.45',
      currency: 'LKR',
      return_url: 'https://fixture.invalid/return',
      cancel_url: 'https://fixture.invalid/cancel',
      notify_url: 'https://fixture.invalid/notify',
      ...buyer,
      hash: '5B8DE1E14D4F4A43BCFA569ADD6AA9B8',
    });
    expect(JSON.stringify(result)).not.toContain('fixture-secret');
    expect(Object.isFrozen(result.fields)).toBe(true);
  });
  it('strict false chooses live address for isolated construction but denies runtime use', () => {
    expect(checkoutDestination(false)).toBe(
      'https://www.payhere.lk/pay/checkout',
    );
    const p = new PayHereCheckout({
      ...testConfiguration(),
      PAYHERE_SANDBOX: 'false',
    });
    expect(p.configuration.sandbox).toBe(false);
    expect(() => p.checkout(order, 1n, buyer)).toThrow();
    expect(() =>
      p.verify(Buffer.from(fixedBody()), 'application/x-www-form-urlencoded'),
    ).toThrow();
  });
  for (const value of ['1', 'TRUE', 'yes', '', undefined])
    it('rejects invalid sandbox boolean ' + String(value), () =>
      expect(
        () =>
          new PayHereCheckout({
            ...testConfiguration(),
            PAYHERE_SANDBOX: value,
          }),
      ).toThrow(),
    );
  for (const key of [
    'PAYHERE_MERCHANT_ID',
    'PAYHERE_MERCHANT_SECRET',
    'PAYHERE_RETURN_URL',
    'PAYHERE_CANCEL_URL',
    'PAYHERE_NOTIFY_URL',
  ])
    it('denies missing ' + key, () =>
      expect(
        () => new PayHereCheckout({ ...testConfiguration(), [key]: undefined }),
      ).toThrow(),
    );
  for (const changes of [
    { PAYMENT_RUNTIME_PROFILE: 'DISABLED' },
    { CORE_SPINE_RUNTIME_PROFILE: 'DISABLED' },
    { NODE_ENV: 'production' },
    { NODE_ENV: undefined },
  ])
    it(
      'denies omitted/default/production runtime ' + JSON.stringify(changes),
      () => {
        const p = new PayHereCheckout({ ...testConfiguration(), ...changes });
        expect(() => p.checkout(order, 1n, buyer)).toThrow();
      },
    );
  it('pins configuration against merchant/secret/environment changes', () => {
    const env = testConfiguration(),
      p = new PayHereCheckout(env);
    env.PAYHERE_MERCHANT_SECRET = 'changed';
    expect(() => p.checkout(order, 1n, buyer)).toThrow();
  });
  it('verifies documented form notification using the exact received signed representation', () => {
    const p = new PayHereCheckout(testConfiguration()),
      proof = p.verify(
        Buffer.from(fixedBody()),
        'application/x-www-form-urlencoded; charset=UTF-8',
      );
    expect(proof.amountMinor).toBe(12345n);
    expect(proof.status).toBe('2');
    expect(() => p.requireVerified({ ...proof })).toThrow();
  });
  for (const [old, value] of [
    ['md5sig=00C0362F9FC72CEFD78465C070FC75B6', 'md5sig=abc'],
    ['123.45', '123.46'],
    ['payhere_currency=LKR', 'payhere_currency=USD'],
    ['merchant_id=1234567', 'merchant_id=7654321'],
    ['status_code=2', 'status_code=-2'],
  ])
    it(
      'rejects signature/merchant/amount/currency/status tampering ' + old,
      () =>
        expect(() =>
          new PayHereCheckout(testConfiguration()).verify(
            Buffer.from(fixedBody().replace(old, value)),
            'application/x-www-form-urlencoded',
          ),
        ).toThrow(CollectionConflict),
    );
  for (const tail of [
    '&merchant_id=1234567',
    '&%6derchant_id=1234567',
    '&status_code=2',
    '&md5sig=x',
    '&payment_id=99',
    '&bad=%FF',
    '&x=%',
  ])
    it('rejects duplicate or malformed form ' + tail, () =>
      expect(() =>
        new PayHereCheckout(testConfiguration()).verify(
          Buffer.from(fixedBody() + tail),
          'application/x-www-form-urlencoded',
        ),
      ).toThrow(),
    );
  it('rejects oversized/JSON/malformed UTF8 bodies', () => {
    const p = new PayHereCheckout(testConfiguration());
    for (const raw of [
      Buffer.alloc(8193),
      Buffer.from([255]),
      Buffer.from('bad'),
    ])
      expect(() =>
        p.verify(raw, 'application/x-www-form-urlencoded'),
      ).toThrow();
    expect(() =>
      p.verify(Buffer.from(fixedBody()), 'application/json'),
    ).toThrow();
  });
  it('validates buyer and callback URLs before form exposure', () => {
    expect(
      () =>
        new PayHereCheckout({
          ...testConfiguration(),
          PAYHERE_NOTIFY_URL: 'http://untrusted.invalid/notify',
        }),
    ).toThrow();
    const p = new PayHereCheckout(testConfiguration());
    expect(() =>
      p.checkout(order, 1n, { ...buyer, email: 'not-email' }),
    ).toThrow();
    expect(() => p.checkout('arbitrary/order', 1n, buyer)).toThrow();
  });
});
