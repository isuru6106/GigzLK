import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/database.service';
import {
  FinancialHistoryService,
  FinancialReadAuthority,
  type FinancialAdmission,
} from '../src/payments/financial-history';
import { FixtureReleaseService } from './completion.fixture';
import {
  MoneyMovementAuthority,
  MoneyMovementRecovery,
  MoneyMovementService,
  type MovementObservation,
} from '../src/payments/money-movements';
import type { MoneyMovement } from '../src/generated/prisma/client';

describe('Committed financial documents and party history (PostgreSQL)', () => {
  const db = new DatabaseService();
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname != '/gigzlk_payment_test'
    )
      throw Error('Isolated DB required');
    await db.$connect();
  });
  afterAll(() => db.$disconnect());
  async function fixture() {
    const p = await db.payment.create({
      data: {
        assignmentId: randomUUID(),
        grossMinor: 10001n,
        fundedAt: new Date(),
        approvedAt: new Date(),
      },
    });
    const publisher = '00000000-0000-4000-8000-000000000003';
    let actor = publisher,
      allowed = true;
    const admission: FinancialAdmission = {
      verify: () =>
        Promise.resolve({ serviceId: 'synthetic', accountId: actor }),
      parties: (assignmentId) =>
        Promise.resolve({
          assignmentId,
          workerAccountId: p.assignmentId,
          publisherAccountId: publisher,
          contractRevision: 1,
        }),
      requireRead: () =>
        allowed ? Promise.resolve() : Promise.reject(Error('Fixture denied')),
    };
    class Authority extends FinancialReadAuthority {
      override admit() {
        return Promise.resolve(admission);
      }
    }
    return {
      p,
      admission,
      service: new FinancialHistoryService(db, new Authority()),
      setActor: (v: string) => {
        actor = v;
      },
      deny: () => {
        allowed = false;
      },
    };
  }
  it('keeps empty/unreleased history honest and denies an unearned statement', async () => {
    const { p, service } = await fixture();
    const history = await service.history('synthetic', p.id);
    expect(history.release).toBeNull();
    expect(history.refunds).toEqual([]);
    await expect(service.document('synthetic', p.id)).rejects.toThrow();
  });
  it('renders stable historical amounts without creating another financial movement', async () => {
    const { p, service } = await fixture();
    await new FixtureReleaseService(db).release(
      p.id,
      'synthetic-release',
      randomUUID(),
    );
    const first = await service.document('synthetic', p.id);
    expect(first.metadata).toMatchObject({
      type: 'INTERNAL_RELEASE_STATEMENT',
      grossMinor: '10001',
      commissionMinor: '1000',
      netMinor: '9001',
      currency: 'LKR',
      taxInvoice: false,
    });
    expect(first.printableHtml).toContain('not confirmed bank payout');
    expect(await service.document('synthetic', p.id)).toEqual(first);
    expect(await db.releaseJournal.count({ where: { paymentId: p.id } })).toBe(
      1,
    );
    expect(await db.moneyMovement.count({ where: { paymentId: p.id } })).toBe(
      0,
    );
  });
  it('conceals foreign parties and current disclosure revocation', async () => {
    const f = await fixture();
    f.setActor(randomUUID());
    await expect(f.service.history('synthetic', f.p.id)).rejects.toThrow();
    f.setActor('00000000-0000-4000-8000-000000000003');
    f.deny();
    await expect(f.service.history('synthetic', f.p.id)).rejects.toThrow();
  });
  it('rejects identity substitution and final disclosure denial', async () => {
    const f = await fixture();
    let checks = 0;
    f.admission.requireRead = () =>
      ++checks === 2
        ? Promise.reject(Error('Fixture disclosure revoked'))
        : Promise.resolve();
    await expect(f.service.history('synthetic', f.p.id)).rejects.toThrow(
      'Fixture disclosure revoked',
    );
    f.admission.requireRead = () => Promise.resolve();
    let verifies = 0;
    f.admission.verify = () =>
      Promise.resolve({
        serviceId: 'synthetic',
        accountId:
          ++verifies < 3
            ? '00000000-0000-4000-8000-000000000003'
            : f.p.assignmentId,
      });
    await expect(f.service.history('synthetic', f.p.id)).rejects.toThrow();
  });
  it('pages refunds deterministically and separates reservations, confirmed refunds and current restrictions', async () => {
    const f = await fixture();
    class Synthetic extends MoneyMovementAuthority {
      override admit() {
        return Promise.resolve({
          serviceId: 'synthetic',
          accountId: '00000000-0000-4000-8000-000000000003',
        });
      }
      override check() {
        return Promise.resolve();
      }
    }
    class ProviderFixture extends MoneyMovementRecovery {
      override observe(m: MoneyMovement): Promise<MovementObservation> {
        return Promise.resolve({
          movementId: m.id,
          operationId: m.operationId,
          amountMinor: m.amountMinor.toString(),
          currency: 'LKR',
          providerReference: 'fixture-' + m.id,
          state: 'PAID',
        });
      }
    }
    const movements = new MoneyMovementService(
      db,
      new Synthetic(),
      new ProviderFixture(),
    );
    const operationId = randomUUID();
    await movements.request(
      { kind: 'REFUND', operationId, paymentId: f.p.id, amountMinor: '101' },
      'fixture',
    );
    await movements.request(
      {
        kind: 'REFUND',
        operationId: randomUUID(),
        paymentId: f.p.id,
        amountMinor: '102',
      },
      'fixture',
    );
    const reserved = await f.service.history('fixture', f.p.id);
    expect(reserved.totals.confirmedRefundMinor).toBe('0');
    const page = await f.service.history('fixture', f.p.id, 0, 1);
    const next = await f.service.history('fixture', f.p.id, 1, 1);
    expect(
      new Set([...page.refunds, ...next.refunds].map((r) => r.transactionId))
        .size,
    ).toBe(2);
    expect(await f.service.history('fixture', f.p.id, 0, 1)).toEqual(page);
    await movements.reconcile(operationId, 'fixture');
    await db.payment.update({
      where: { id: f.p.id },
      data: { holdActive: true },
    });
    const confirmed = await f.service.history('fixture', f.p.id);
    expect(confirmed.totals).toEqual({
      confirmedRefundMinor: '101',
      retainedFundingMinor: '9900',
    });
    expect(confirmed.currentRestrictions).toEqual({
      legacyHold: true,
      activeOwnedHoldCount: 0,
    });
    expect(confirmed.release).toBeNull();
  });
});
