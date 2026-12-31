import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import type { Prisma } from '../src/generated/prisma/client';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/database.service';
import {
  PayHereCheckout,
  CollectionConflict,
  CollectionUnavailable,
} from '../src/payhere/payhere.provider';
import { PayHereCollectionService } from '../src/payhere/collection.service';
import { PayHereCollectionAuthority } from '../src/payhere/collection.ports';
import { PaymentReleaseService } from '../src/payments/payment-release.service';
import {
  SyntheticCollectionAuthority,
  environment,
  notification,
} from './payhere.fixture';
const formType = 'application/x-www-form-urlencoded';
describe('PayHere sandbox collection with real PostgreSQL; provider callbacks are synthetic', () => {
  const db = new DatabaseService();
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/gigzlk_payment_test'
    )
      throw Error('Requires isolated payment test database');
    await db.$connect();
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  async function fixture() {
    const payment = await db.payment.create({
        data: { assignmentId: randomUUID(), grossMinor: 10001n },
      }),
      auth = new SyntheticCollectionAuthority(),
      env = environment(),
      provider = new PayHereCheckout(env),
      service = new PayHereCollectionService(db, auth, provider),
      operation = randomUUID();
    return { payment, auth, provider, service, operation, env };
  }
  async function prepared() {
    const f = await fixture(),
      result = await f.service.checkout(f.payment.id, f.operation);
    return { ...f, result, order: result.orderId };
  }
  async function counts(id: string) {
    return {
      receipts: await db.payHereNotifyReceipt.count({
        where: { attemptId: id },
      }),
      journals: await db.payHereCollectionJournal.count({
        where: { attemptId: id },
      }),
      events: await db.payHereCollectionEvent.count({
        where: { attemptId: id },
      }),
    };
  }
  async function lockedRequests(
    paymentId: string,
    start: () => Promise<unknown>[],
    revoke: () => void,
    expectedWaiters: number,
  ) {
    const blocker = new Client({ connectionString: process.env.DATABASE_URL });
    await blocker.connect();
    let pending: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM "Payment" WHERE id=$1 FOR UPDATE', [
        paymentId,
      ]);
      pending = Promise.allSettled(start());
      const {
        rows: [{ pid }],
      } = await blocker.query<{ pid: number }>('SELECT pg_backend_pid() pid');
      const deadline = Date.now() + 3000;
      for (;;) {
        // A second row-lock waiter may wait behind the first waiter rather than
        // naming the original holder directly. Follow the exact holder's chain.
        const rows = await db.$queryRaw<
          { n: bigint }[]
        >`WITH RECURSIVE waiting(pid) AS (
            SELECT pid FROM pg_stat_activity WHERE ${pid}=ANY(pg_blocking_pids(pid))
            UNION
            SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid=ANY(pg_blocking_pids(a.pid))
          ) SELECT count(*) n FROM waiting`;
        if (Number(rows[0].n) >= expectedWaiters) break;
        if (Date.now() > deadline)
          throw Error('Expected exact fixture lock wait');
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      revoke();
      await blocker.query('COMMIT');
      return await pending;
    } finally {
      await blocker.query('ROLLBACK').catch(() => {});
      await blocker.end();
      if (pending) await pending;
    }
  }
  for (const withdrawal of [
    'callback registration',
    'runtime profile',
    'merchant configuration',
  ])
    it(
      'rolls back every webhook effect when ' +
        withdrawal +
        ' changes during final attempt UPDATE',
      async () => {
        const f = await prepared();
        let entered!: () => void, resume!: () => void;
        const waiting = new Promise<void>((r) => {
            entered = r;
          }),
          released = new Promise<void>((r) => {
            resume = r;
          });
        const scoped = new Proxy(db, {
          get(target, key) {
            if (key === '$transaction')
              return <T>(run: (tx: Prisma.TransactionClient) => Promise<T>) =>
                target.$transaction(
                  async (tx) => {
                    const attempt = new Proxy(tx.payHereAttempt, {
                      get(model, method) {
                        if (method === 'update')
                          return async (
                            ...args: Parameters<typeof model.update>
                          ) => {
                            const result = await model.update(...args);
                            entered();
                            await released;
                            return result;
                          };
                        const value: unknown = Reflect.get(model, method);
                        return typeof value === 'function'
                          ? (...args: unknown[]): unknown =>
                              Reflect.apply(value, model, args) as unknown
                          : value;
                      },
                    });
                    return run(
                      new Proxy(tx, {
                        get(transaction, member) {
                          if (member === 'payHereAttempt') return attempt;
                          const value: unknown = Reflect.get(
                            transaction,
                            member,
                          );
                          return typeof value === 'function'
                            ? (...args: unknown[]): unknown =>
                                Reflect.apply(
                                  value,
                                  transaction,
                                  args,
                                ) as unknown
                            : value;
                        },
                      }),
                    );
                  },
                  { isolationLevel: 'Serializable', timeout: 15000 },
                );
            const value: unknown = Reflect.get(target, key);
            return typeof value === 'function'
              ? (...args: unknown[]): unknown =>
                  Reflect.apply(value, target, args) as unknown
              : value;
          },
        });
        const service = new PayHereCollectionService(
          scoped,
          f.auth,
          f.provider,
        );
        const raw = notification(f.order),
          pending = service.notify(raw, formType);
        void pending.catch(() => {});
        try {
          await waiting;
          // Held transaction has written receipt/journal/event, but none may leak.
          expect(await counts(f.result.attemptId)).toEqual({
            receipts: 0,
            journals: 0,
            events: 0,
          });
          if (withdrawal === 'callback registration')
            f.auth.denied = 'callback';
          if (withdrawal === 'runtime profile')
            f.env.PAYMENT_RUNTIME_PROFILE = 'DISABLED';
          if (withdrawal === 'merchant configuration')
            f.env.PAYHERE_MERCHANT_ID = '7654321';
          resume();
          await expect(pending).rejects.toThrow(CollectionUnavailable);
          expect(await counts(f.result.attemptId)).toEqual({
            receipts: 0,
            journals: 0,
            events: 0,
          });
          const attempt = await db.payHereAttempt.findUniqueOrThrow({
            where: { id: f.result.attemptId },
          });
          expect(attempt.state).toBe('CHECKOUT_PREPARED');
          expect(attempt.providerPaymentId).toBeNull();
          const payment = await db.payment.findUniqueOrThrow({
            where: { id: f.payment.id },
          });
          expect(payment.fundedAt).toBeNull();
          expect(payment.releasedAt).toBeNull();
        } finally {
          resume();
          await pending.catch(() => {});
          f.auth.denied = null;
          Object.assign(f.env, environment());
        }
        // Recover using the original verified callback/order, never a replacement.
        await expect(f.service.notify(raw, formType)).resolves.toBe('OK');
        await expect(f.service.notify(raw, formType)).resolves.toBe('OK');
        expect(await counts(f.result.attemptId)).toEqual({
          receipts: 1,
          journals: 1,
          events: 1,
        });
      },
    );

  it('lost database acknowledgement after commit recovers the original callback without a second journal', async () => {
    const f = await prepared();
    let loseAck = true;
    const lostAckDatabase = new Proxy(db, {
      get(target, key) {
        if (key === '$transaction')
          return async <T>(
            run: (tx: Prisma.TransactionClient) => Promise<T>,
          ) => {
            const result = await target.$transaction(run, {
              isolationLevel: 'Serializable',
              timeout: 15000,
            });
            if (loseAck) {
              loseAck = false;
              throw new Error('SYNTHETIC_DATABASE_ACK_LOST');
            }
            return result;
          };
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function'
          ? (...args: unknown[]): unknown =>
              Reflect.apply(value, target, args) as unknown
          : value;
      },
    });
    const uncertain = new PayHereCollectionService(
      lostAckDatabase,
      f.auth,
      f.provider,
    );
    const original = notification(f.order);
    await expect(uncertain.notify(original, formType)).rejects.toThrow(
      'SYNTHETIC_DATABASE_ACK_LOST',
    );
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 1,
      journals: 1,
      events: 1,
    });
    // A fresh service represents restart: use the same order/callback/operation.
    const restarted = new PayHereCollectionService(
      db,
      f.auth,
      new PayHereCheckout(f.env),
    );
    await expect(restarted.notify(original, formType)).resolves.toBe('OK');
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 1,
      journals: 1,
      events: 1,
    });
    expect((await restarted.lookup(f.operation)).attemptId).toBe(
      f.result.attemptId,
    );
    expect(
      (await restarted.checkout(f.payment.id, f.operation)).checkout,
    ).toBeUndefined();
    expect(
      await db.payHereAttempt.count({ where: { paymentId: f.payment.id } }),
    ).toBe(1);
    const payment = await db.payment.findUniqueOrThrow({
      where: { id: f.payment.id },
    });
    expect(payment.fundedAt).toBeNull();
    expect(payment.releasedAt).toBeNull();
  });

  it('invalid signature and malformed/duplicate payloads never create a receipt or funded state', async () => {
    const f = await prepared(),
      valid = notification(f.order).toString();
    for (const raw of [
      valid.replace(/md5sig=[^&]+/, 'md5sig=' + '0'.repeat(32)),
      valid + '&order_id=' + f.order,
      valid.replace('payhere_amount=100.01', 'payhere_amount=100.02'),
      valid + '&recipient_email=synthetic%0Aprivate',
    ]) {
      await expect(
        f.service.notify(Buffer.from(raw), formType),
      ).rejects.toThrow(CollectionConflict);
      expect(await counts(f.result.attemptId)).toEqual({
        receipts: 0,
        journals: 0,
        events: 0,
      });
    }
    const payment = await db.payment.findUniqueOrThrow({
      where: { id: f.payment.id },
    });
    expect(payment.fundedAt).toBeNull();
    expect(payment.releasedAt).toBeNull();
  });
  it('duplicate callbacks wait on the exact payment lock then commit one effect', async () => {
    const f = await prepared(),
      raw = notification(f.order);
    const results = await lockedRequests(
      f.payment.id,
      () => [f.service.notify(raw, formType), f.service.notify(raw, formType)],
      () => {},
      2,
    );
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 1,
      journals: 1,
      events: 1,
    });
  });
  it('callback authority revoked during the observed lock wait leaves no effects', async () => {
    const f = await prepared();
    const results = await lockedRequests(
      f.payment.id,
      () => [f.service.notify(notification(f.order), formType)],
      () => {
        f.auth.denied = 'callback';
      },
      1,
    );
    expect(results[0].status).toBe('rejected');
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 0,
      journals: 0,
      events: 0,
    });
  });
  it('checkout authority revoked during the observed lock wait leaves no reservation', async () => {
    const f = await fixture();
    const results = await lockedRequests(
      f.payment.id,
      () => [f.service.checkout(f.payment.id, f.operation)],
      () => {
        f.auth.denied = 'payment-lock';
      },
      1,
    );
    expect(results[0].status).toBe('rejected');
    expect(
      await db.payHereAttempt.count({ where: { paymentId: f.payment.id } }),
    ).toBe(0);
  });
  it('persists exact order, environment and operation before one-time form disclosure', async () => {
    const f = await prepared();
    expect(f.result.checkout?.fields.amount).toBe('100.01');
    expect(f.result.orderId).toMatch(/^PH[A-F0-9]{24}$/);
    const a = await db.payHereAttempt.findUniqueOrThrow({
      where: { id: f.result.attemptId },
    });
    expect(a.checkoutExposed).toBe(true);
    expect(a.assignmentId).toBe(f.payment.assignmentId);
    expect(a.environment).toBe('SANDBOX');
    expect(
      (await f.service.checkout(f.payment.id, f.operation)).checkout,
    ).toBeUndefined();
  });
  it('concurrent duplicate checkouts expose one form and create one attempt', async () => {
    const f = await fixture(),
      results = await Promise.all([
        f.service.checkout(f.payment.id, f.operation),
        f.service.checkout(f.payment.id, f.operation),
      ]);
    expect(results[0].attemptId).toBe(results[1].attemptId);
    expect(results.filter((r) => r.checkout).length).toBe(1);
  });
  it('different concurrent operation IDs cannot reserve the same payment twice', async () => {
    const f = await fixture(),
      results = await Promise.allSettled([
        f.service.checkout(f.payment.id, f.operation),
        f.service.checkout(f.payment.id, randomUUID()),
      ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await db.payHereAttempt.count({ where: { paymentId: f.payment.id } }),
    ).toBe(1);
  });
  it('rejects operation rebinding and isolates caller scopes', async () => {
    const f = await prepared(),
      other = await fixture();
    await expect(
      f.service.checkout(other.payment.id, f.operation),
    ).rejects.toThrow();
    f.auth.scope = 'synthetic:foreign';
    await expect(f.service.lookup(f.operation)).rejects.toThrow();
  });
  it('retains original reservation after disclosure denial; recovery never reissues checkout', async () => {
    const f = await fixture();
    f.auth.denied = 'disclosure';
    await expect(
      f.service.checkout(f.payment.id, f.operation),
    ).rejects.toThrow();
    f.auth.denied = null;
    const r = await f.service.reconcile(f.operation);
    expect(r.reconciliation).toBe('MANUAL_PROVIDER_RECONCILIATION_REQUIRED');
    expect(
      (await f.service.checkout(f.payment.id, f.operation)).checkout,
    ).toBeUndefined();
  });
  it('success callback creates one receipt, balanced sandbox journal and disabled event without live funding', async () => {
    const f = await prepared();
    expect(await f.service.notify(notification(f.order), formType)).toBe('OK');
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 1,
      journals: 1,
      events: 1,
    });
    const j = await db.payHereCollectionJournal.findFirstOrThrow({
      where: { attemptId: f.result.attemptId },
    });
    expect(j.debitMinor).toBe(j.creditMinor);
    expect(j.commissionQuoteMinor).toBe(1000n);
    expect(j.netQuoteMinor).toBe(9001n);
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: f.payment.id } }))
        .fundedAt,
    ).toBeNull();
    expect(
      (
        await db.payHereCollectionEvent.findFirstOrThrow({
          where: { attemptId: f.result.attemptId },
        })
      ).enabled,
    ).toBe(false);
  });
  it('sequential and concurrent identical callbacks acknowledge without another financial effect', async () => {
    const f = await prepared(),
      raw = notification(f.order);
    await f.service.notify(raw, formType);
    expect(
      await Promise.all([
        f.service.notify(raw, formType),
        f.service.notify(raw, formType),
      ]),
    ).toEqual(['OK', 'OK']);
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 1,
      journals: 1,
      events: 1,
    });
  });
  for (const [code, state] of [
    ['0', 'PENDING'],
    ['-1', 'CANCELLED'],
    ['-2', 'FAILED'],
  ])
    it(
      'records documented ' + state + ' distinctly without financial effect',
      async () => {
        const f = await prepared();
        await f.service.notify(notification(f.order, code), formType);
        expect((await f.service.lookup(f.operation)).state).toBe(state);
        expect(await counts(f.result.attemptId)).toEqual({
          receipts: 1,
          journals: 0,
          events: 0,
        });
      },
    );
  it('late pending/failure/cancellation never downgrades confirmed collection', async () => {
    const f = await prepared();
    for (const code of ['2', '0', '-1', '-2'])
      await f.service.notify(notification(f.order, code), formType);
    expect((await f.service.lookup(f.operation)).state).toBe('COLLECTED');
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 4,
      journals: 1,
      events: 1,
    });
  });
  it('late success after failed/cancelled status may establish collection once', async () => {
    const f = await prepared();
    for (const code of ['-2', '-1', '2', '0'])
      await f.service.notify(notification(f.order, code), formType);
    expect((await f.service.lookup(f.operation)).state).toBe('COLLECTED');
  });
  it('chargeback creates an explicit balanced reversal, keeps history and never unsets live flags', async () => {
    const f = await prepared();
    await f.service.notify(notification(f.order), formType);
    await f.service.notify(notification(f.order, '-3'), formType);
    await f.service.notify(notification(f.order, '-3'), formType);
    await f.service.notify(notification(f.order, '2'), formType);
    expect((await f.service.lookup(f.operation)).state).toBe('CHARGEDBACK');
    const j = await db.payHereCollectionJournal.findMany({
      where: { attemptId: f.result.attemptId },
      orderBy: { phase: 'asc' },
    });
    expect(j).toHaveLength(2);
    expect(j[0].debitAccount).toBe(j[1].creditAccount);
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 2,
      journals: 2,
      events: 2,
    });
  });
  it('chargeback received before success is retained and later balanced atomically', async () => {
    const f = await prepared();
    await f.service.notify(notification(f.order, '-3'), formType);
    expect((await f.service.lookup(f.operation)).reviewRequired).toBe(true);
    expect(
      await db.payHereCollectionJournal.count({
        where: { attemptId: f.result.attemptId },
      }),
    ).toBe(0);
    await f.service.notify(notification(f.order, '2'), formType);
    expect((await f.service.lookup(f.operation)).state).toBe('CHARGEDBACK');
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 2,
      journals: 2,
      events: 2,
    });
  });
  it('success/chargeback concurrency is serialized with one collection and one reversal', async () => {
    const f = await prepared();
    await Promise.all([
      f.service.notify(notification(f.order, '2'), formType),
      f.service.notify(notification(f.order, '-3'), formType),
    ]);
    expect((await f.service.lookup(f.operation)).state).toBe('CHARGEDBACK');
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 2,
      journals: 2,
      events: 2,
    });
  });
  it('rejects unknown orders and correctly signed amount/currency/merchant mismatches', async () => {
    const f = await prepared();
    for (const raw of [
      notification('PHAAAAAAAAAAAAAAAAAAAAAAAA'),
      notification(f.order, '2', '100.02'),
      notification(f.order, '2', '100.01', '320025071278', {
        payhere_currency: 'USD',
      }),
      notification(f.order, '2', '100.01', '320025071278', {
        merchant_id: '7654321',
      }),
    ])
      await expect(f.service.notify(raw, formType)).rejects.toThrow();
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 0,
      journals: 0,
      events: 0,
    });
  });
  it('rejects conflicting payment identity replay and cross-order reuse', async () => {
    const a = await prepared(),
      b = await prepared();
    await a.service.notify(notification(a.order), formType);
    await expect(
      a.service.notify(
        notification(a.order, '2', '100.01', '999999'),
        formType,
      ),
    ).rejects.toThrow(CollectionConflict);
    await expect(
      b.service.notify(
        notification(
          b.order,
          '2',
          '100.01',
          (
            await db.payHereAttempt.findUniqueOrThrow({
              where: { id: a.result.attemptId },
            })
          ).providerPaymentId!,
        ),
        formType,
      ),
    ).rejects.toThrow();
    expect(await counts(b.result.attemptId)).toEqual({
      receipts: 0,
      journals: 0,
      events: 0,
    });
  });
  for (const table of [
    'PayHereNotifyReceipt',
    'PayHereCollectionJournal',
    'PayHereCollectionEvent',
  ])
    it(
      'rolls back receipt/state/journal/event if ' +
        table +
        ' persistence fails',
      async () => {
        const f = await prepared(),
          name = 'fail_' + randomUUID().replaceAll('-', '');
        await db.$executeRawUnsafe(
          `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic persistence failure'; END; $$`,
        );
        await db.$executeRawUnsafe(
          `CREATE TRIGGER ${name} BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION ${name}()`,
        );
        try {
          await expect(
            f.service.notify(notification(f.order), formType),
          ).rejects.toThrow();
          expect(await counts(f.result.attemptId)).toEqual({
            receipts: 0,
            journals: 0,
            events: 0,
          });
          expect((await f.service.lookup(f.operation)).state).toBe(
            'CHECKOUT_PREPARED',
          );
        } finally {
          await db.$executeRawUnsafe(`DROP TRIGGER ${name} ON "${table}"`);
          await db.$executeRawUnsafe(`DROP FUNCTION ${name}()`);
        }
      },
    );
  it('current callback registration denial cannot write even with a valid provider signature', async () => {
    const f = await prepared();
    f.auth.denied = 'callback';
    await expect(
      f.service.notify(notification(f.order), formType),
    ).rejects.toThrow();
    expect(await counts(f.result.attemptId)).toEqual({
      receipts: 0,
      journals: 0,
      events: 0,
    });
  });
  it('default authority still denies checkout and callback independently of credentials', async () => {
    const f = await prepared(),
      denied = new PayHereCollectionService(
        db,
        new PayHereCollectionAuthority(),
        f.provider,
      );
    await expect(denied.checkout(f.payment.id, randomUUID())).rejects.toThrow(
      CollectionUnavailable,
    );
    await expect(
      denied.notify(notification(f.order), formType),
    ).rejects.toThrow(CollectionUnavailable);
  });
  it('collection preserves independently owned/legacy holds and cannot authorize release', async () => {
    const f = await fixture();
    await db.payment.update({
      where: { id: f.payment.id },
      data: { holdActive: true },
    });
    await db.paymentHold.create({
      data: {
        ownerScope: 'synthetic:dispute',
        holdReference: randomUUID(),
        paymentId: f.payment.id,
        binding: { caseId: randomUUID() },
      },
    });
    const r = await f.service.checkout(f.payment.id, f.operation);
    await f.service.notify(notification(r.orderId), formType);
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: f.payment.id } }))
        .holdActive,
    ).toBe(true);
    expect(
      await db.paymentHold.count({
        where: { paymentId: f.payment.id, removedAt: null },
      }),
    ).toBe(1);
    await expect(
      new PaymentReleaseService(db).release(
        f.payment.id,
        randomUUID(),
        'synthetic-release',
      ),
    ).rejects.toThrow();
    expect(
      await db.releaseJournal.count({ where: { paymentId: f.payment.id } }),
    ).toBe(0);
  });
  it('database rejects journal imbalance, immutable history edits and dispatch activation', async () => {
    const f = await prepared();
    await f.service.notify(notification(f.order), formType);
    await expect(
      db.$executeRaw`UPDATE "PayHereCollectionJournal" SET "debitMinor"=1 WHERE "attemptId"=${f.result.attemptId}::uuid`,
    ).rejects.toThrow();
    await expect(
      db.$executeRaw`UPDATE "PayHereAttempt" SET "grossMinor"=2 WHERE id=${f.result.attemptId}::uuid`,
    ).rejects.toThrow();
    await expect(
      db.$executeRaw`UPDATE "PayHereCollectionEvent" SET enabled=true WHERE "attemptId"=${f.result.attemptId}::uuid`,
    ).rejects.toThrow();
    await expect(
      db.$executeRaw`DELETE FROM "PayHereNotifyReceipt" WHERE "attemptId"=${f.result.attemptId}::uuid`,
    ).rejects.toThrow();
  });
});
