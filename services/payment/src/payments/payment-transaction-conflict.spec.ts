import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';
import { isPaymentTransactionConflict } from './payment-transaction-conflict';

describe('Payment transaction conflict classification', () => {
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
