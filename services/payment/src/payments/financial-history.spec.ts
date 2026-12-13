jest.mock('../database.service', () => ({ DatabaseService: class {} }));
jest.mock('../generated/prisma/client', () => ({
  Prisma: { TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } },
}));
import { randomUUID } from 'node:crypto';
import {
  FinancialHistoryService,
  FinancialReadAuthority,
} from './financial-history';
import { DatabaseService } from '../database.service';
import { FinancialHistoryController } from './financial-history.controller';

describe('Financial reads remain default-denying', () => {
  const authority = new FinancialReadAuthority();
  const db = { $transaction: jest.fn() };
  const service = new FinancialHistoryService(
    db as unknown as DatabaseService,
    authority,
  );
  it('denies history/documents without reading private tables', async () => {
    await expect(
      service.history('opaque-proof', randomUUID()),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    await expect(
      service.document('opaque-proof', randomUUID()),
    ).rejects.toMatchObject({ response: { code: 'AUTH_UNAVAILABLE' } });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('bounds queries and rejects supplied roles/identities', () => {
    expect(() => service.history('opaque', randomUUID(), 0, 101)).toThrow();
    const controller = new FinancialHistoryController(service);
    expect(() =>
      controller.history('Bearer opaque', randomUUID(), { role: 'ADMIN' }),
    ).toThrow();
    expect(() => controller.statement(undefined, randomUUID(), {})).toThrow();
    expect(() =>
      controller.history('Bearer opaque', randomUUID(), {
        offset: ['0'] as unknown as string,
      }),
    ).toThrow();
  });
});
