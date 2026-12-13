import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';
import { isPaymentTransactionConflict } from './payment-transaction-conflict';

describe('Payment transaction conflict classification', () => {
  it.each(['40001', '40P01'])(
    'recognizes a direct COMMIT adapter conflict %s',
    (state) => {
      const error = new Error('TransactionWriteConflict', {
        cause: { kind: 'TransactionWriteConflict', originalCode: state },
      });
      error.name = 'DriverAdapterError';
      expect(isPaymentTransactionConflict(error)).toBe(true);
    },
  );
  it.each(['08006', '23514', undefined])(
    'does not retry ambiguous or unrelated adapter errors %s',
    (state) => {
      const error = new Error('driver error', {
        cause: { kind: 'TransactionWriteConflict', originalCode: state },
      });
      error.name = 'DriverAdapterError';
      expect(isPaymentTransactionConflict(error)).toBe(false);
    },
  );
  it.each(['40001', '40P01'])(
    'recognizes direct and adapter-wrapped SQLSTATE %s',
    (state) => {
      for (const meta of [
        { code: state },
        { driverAdapterError: { cause: { originalCode: state } } },
      ]) {
        expect(
          isPaymentTransactionConflict(
            new PrismaClientKnownRequestError('conflict', {
              code: 'P2010',
              clientVersion: 'test',
              meta,
            }),
          ),
        ).toBe(true);
      }
    },
  );
  it('does not retry unrelated SQL errors or ordinary authority failures', () => {
    expect(
      isPaymentTransactionConflict(
        new PrismaClientKnownRequestError('constraint', {
          code: 'P2010',
          clientVersion: 'test',
          meta: { code: '23514' },
        }),
      ),
    ).toBe(false);
    expect(isPaymentTransactionConflict(new Error('AUTH_UNAVAILABLE'))).toBe(
      false,
    );
  });
});
