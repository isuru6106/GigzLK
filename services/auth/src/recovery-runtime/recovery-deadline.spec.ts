import type { DatabaseService } from '../database.service';
import type { RecoveryConfig } from './recovery-config';
import { RecoveryDeadline } from './recovery-deadline';
import { boundedRecoveryTransaction } from './recovery-store';

describe('receiver-local remaining recovery budget', () => {
  const config = {
    budgets: {
      maxWaitMs: 250,
      transactionMs: 1500,
      statementMs: 750,
      lockMs: 250,
    },
  } as RecoveryConfig;

  it('withholds late settlement success without claiming rollback', async () => {
    let now = 0;
    const budget = new RecoveryDeadline(600, () => now);
    const database = {
      client: {
        $transaction: async (callback: (tx: unknown) => Promise<string>) => {
          const value = await callback({
            $queryRaw: jest.fn().mockResolvedValue([]),
          });
          now = 600;
          return value;
        },
      },
    } as unknown as DatabaseService;
    await expect(
      boundedRecoveryTransaction(
        database,
        config,
        () => Promise.resolve('synthetic committed result'),
        budget,
      ),
    ).rejects.toThrow();
  });

  it('shares remaining time across acquisition and transaction without extending ceilings', () => {
    let now = 0;
    const budget = new RecoveryDeadline(6500, () => now);
    expect(budget.transactionLimits(config.budgets)).toEqual({
      maxWait: 250,
      timeout: 1500,
    });
    now = 6000;
    expect(budget.transactionLimits(config.budgets)).toEqual({
      maxWait: 250,
      timeout: 250,
    });
    now = 6497;
    expect(() => budget.transactionLimits(config.budgets)).toThrow();
  });

  it('recomputes positive SQL timeouts after acquisition consumes most remaining time', async () => {
    let now = 0;
    const budget = new RecoveryDeadline(600, () => now);
    const query = jest
      .fn<Promise<unknown[]>, [TemplateStringsArray, ...unknown[]]>()
      .mockResolvedValue([]);
    const transaction = jest.fn(
      async (
        run: (tx: unknown) => Promise<string>,
        options: { maxWait: number; timeout: number },
      ) => {
        void options;
        now = 480;
        return run({ $queryRaw: query });
      },
    );
    const result = await boundedRecoveryTransaction(
      { client: { $transaction: transaction } } as unknown as DatabaseService,
      config,
      () => Promise.resolve('read-only fixture'),
      budget,
    );
    expect(result).toBe('read-only fixture');
    expect(transaction.mock.calls[0]).toHaveLength(2);
    expect(transaction.mock.calls[0][1]).toEqual({
      maxWait: 250,
      timeout: 350,
    });
    expect(query.mock.calls[0].slice(1)).toEqual(['118', '119']);
  });

  it('denies exhausted work before pool acquisition and never sets a zero SQL timeout', async () => {
    const transaction = jest.fn();
    const database = {
      client: { $transaction: transaction },
    } as unknown as DatabaseService;
    let now = 0;
    const budget = new RecoveryDeadline(100, () => now);
    now = 98;
    await expect(
      boundedRecoveryTransaction(database, config, jest.fn(), budget),
    ).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects work after a pool wait exhausts the envelope before executing the callback', async () => {
    let now = 0;
    const budget = new RecoveryDeadline(600, () => now);
    const query = jest.fn(),
      run = jest.fn();
    const database = {
      client: {
        $transaction: async (callback: (tx: unknown) => Promise<void>) => {
          now = 600;
          return callback({ $queryRaw: query });
        },
      },
    } as unknown as DatabaseService;
    await expect(
      boundedRecoveryTransaction(database, config, run, budget),
    ).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects an expired callback boundary rather than claiming commit-time authority', async () => {
    let now = 0;
    const budget = new RecoveryDeadline(600, () => now);
    const database = {
      client: {
        $transaction: (callback: (tx: unknown) => Promise<void>) =>
          callback({ $queryRaw: jest.fn().mockResolvedValue([]) }),
      },
    } as unknown as DatabaseService;
    await expect(
      boundedRecoveryTransaction(
        database,
        config,
        () => {
          now = 600;
          return Promise.resolve('synthetic pending mutation');
        },
        budget,
      ),
    ).rejects.toThrow();
  });
});
