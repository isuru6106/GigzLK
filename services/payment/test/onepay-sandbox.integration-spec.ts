import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect, jest } from '@jest/globals';
import { DatabaseService } from '../src/database.service';
import type { OnePaySandboxAttempt } from '../src/generated/prisma/client';
import { OnePayCollectionRepository } from '../src/onepay/collection.repository';
import { OnePaySandboxCollectionService } from '../src/onepay/collection.service';
import {
  CollectionUnavailable,
  OnePayCallbackVerifier,
  OnePayCollectionAuthority,
  type CollectionPrincipal,
  type CollectionStage,
  type OnePayProvider,
  type CheckoutOutcome,
  type StatusOutcome,
  type TrustedPayment,
} from '../src/onepay/collection.ports';
import { FixtureReleaseService as PaymentReleaseService } from './completion.fixture';

jest.setTimeout(30000);
class SyntheticAuthority extends OnePayCollectionAuthority {
  owner = 'urn:test:collection:user-a';
  denied = false;
  denyDisclosure = false;
  onCheck: (stage: CollectionStage) => Promise<void> = () => Promise.resolve();
  override admit(): Promise<CollectionPrincipal> {
    return Promise.resolve({ scope: this.owner });
  }
  override async check(
    _principal: CollectionPrincipal,
    stage: CollectionStage,
    _resource: TrustedPayment | OnePaySandboxAttempt,
  ) {
    void _principal;
    void _resource;
    await this.onCheck(stage);
    if (this.denied) throw new CollectionUnavailable();
  }
  override customer() {
    return Promise.resolve({
      firstName: 'Sandbox',
      lastName: 'Fixture',
      phone: '+94770000000',
      email: 'test@example.invalid',
    });
  }
  override approveSandboxApp() {
    return Promise.resolve();
  }
  override recovery(attempt: OnePaySandboxAttempt) {
    return Promise.resolve({ scope: attempt.ownerScope });
  }
  override disclose() {
    return this.denyDisclosure
      ? Promise.reject(new CollectionUnavailable())
      : Promise.resolve();
  }
}
class SyntheticProvider implements OnePayProvider {
  readonly enabled = true;
  readonly appId = 'synthetic-sandbox-app';
  readonly transactionId = 'txn_' + randomUUID();
  references: string[] = [];
  amounts: bigint[] = [];
  statusCalls = 0;
  checkoutPending = false;
  statusPending = false;
  amountOverride: bigint | undefined;
  onCheckout: () => Promise<void> = () => Promise.resolve();
  async checkout(reference: string, amount: bigint): Promise<CheckoutOutcome> {
    this.references.push(reference);
    this.amounts.push(amount);
    await this.onCheckout();
    return this.checkoutPending
      ? { kind: 'pending' }
      : {
          kind: 'ready',
          transactionId: this.transactionId,
          url: 'https://checkout.example.invalid/opaque',
        };
  }
  status(): Promise<StatusOutcome> {
    this.statusCalls++;
    return Promise.resolve(
      this.statusPending
        ? { kind: 'pending' }
        : {
            kind: 'paid',
            transactionId: this.transactionId,
            grossMinor: this.amountOverride ?? this.amounts[0],
            currency: 'LKR',
          },
    );
  }
}
// Deliberately fictional proof, never an invented OnePay signature algorithm.
class SyntheticCallbackVerifier extends OnePayCallbackVerifier {
  constructor(private readonly provider: SyntheticProvider) {
    super();
  }
  override verify(raw: Uint8Array) {
    if (!new TextDecoder().decode(raw).startsWith('synthetic-verified:'))
      return Promise.reject(new CollectionUnavailable());
    return Promise.resolve({
      appId: this.provider.appId,
      transactionId: this.provider.transactionId,
    });
  }
}
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('OnePay sandbox persistence with disposable PostgreSQL and synthetic provider authority', () => {
  const db = new DatabaseService();
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/gigzlk_payment_test'
    )
      throw Error('Requires disposable loopback gigzlk_payment_test');
    await db.$connect();
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  async function fixture(legacy = false, grossMinor = 10001n) {
    const payment = await db.payment.create({
      data: {
        assignmentId: randomUUID(),
        grossMinor,
        holdActive: legacy,
      },
    });
    const auth = new SyntheticAuthority(),
      provider = new SyntheticProvider();
    const repository = new OnePayCollectionRepository(db, auth);
    const verifier = new SyntheticCallbackVerifier(provider);
    const service = new OnePaySandboxCollectionService(
      repository,
      auth,
      provider,
      verifier,
    );
    return {
      payment,
      auth,
      provider,
      repository,
      verifier,
      service,
      operationId: randomUUID(),
    };
  }
  it('reserves immutable server-derived bindings before external work and atomically records sandbox evidence only', async () => {
    const f = await fixture(true);
    for (let i = 0; i < 2; i++)
      await db.paymentHold.create({
        data: {
          ownerScope: 'test-dispute-' + i,
          holdReference: randomUUID(),
          paymentId: f.payment.id,
          binding: { case: randomUUID() },
        },
      });
    f.provider.onCheckout = async () => {
      const row = await db.onePaySandboxAttempt.findUniqueOrThrow({
        where: { paymentId: f.payment.id },
      });
      expect(row.state).toBe('RESERVED');
      expect(row.id).toBe(f.provider.references[0]);
      expect(row.grossMinor).toBe(f.payment.grossMinor);
    };
    const result = await f.service.checkout(f.payment.id, f.operationId);
    expect(result.environment).toBe('SANDBOX');
    expect(result.checkoutUrl).toMatch(/^https:/);
    expect((await f.service.reconcile(f.operationId))?.state).toBe('COLLECTED');
    const journal = await db.onePaySandboxJournal.findUniqueOrThrow({
      where: { attemptId: result.attemptId },
    });
    expect(journal.debitMinor).toBe(f.payment.grossMinor);
    expect(journal.creditMinor).toBe(journal.debitMinor);
    expect(journal.commissionQuoteMinor).toBe(
      (f.payment.grossMinor + 5n) / 10n,
    );
    expect(journal.netQuoteMinor + journal.commissionQuoteMinor).toBe(
      journal.debitMinor,
    );
    const stored = await db.payment.findUniqueOrThrow({
      where: { id: f.payment.id },
    });
    expect(stored.fundedAt).toBeNull();
    expect(stored.approvedAt).toBeNull();
    expect(stored.releasedAt).toBeNull();
    expect(stored.version).toBe(0);
    expect(stored.holdActive).toBe(true);
    expect(
      await db.paymentHold.count({
        where: { paymentId: f.payment.id, removedAt: null },
      }),
    ).toBe(2);
    expect(
      await db.onePaySandboxReceipt.count({
        where: { attemptId: result.attemptId },
      }),
    ).toBe(1);
    expect(
      await db.onePaySandboxEvent.count({
        where: { attemptId: result.attemptId },
      }),
    ).toBe(1);
    expect(
      await db.releaseJournal.count({ where: { paymentId: f.payment.id } }),
    ).toBe(0);
    expect(
      await db.simulatedPayout.count({ where: { paymentId: f.payment.id } }),
    ).toBe(0);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: f.payment.id } }),
    ).toBe(0);
    await expect(
      new PaymentReleaseService(db).release(f.payment.id, 'test', randomUUID()),
    ).rejects.toThrow();
  });
  it('concurrent identical requests dispatch checkout exactly once; retries do not redisclose a stored URL', async () => {
    const f = await fixture(),
      entered = gate(),
      finish = gate();
    f.provider.onCheckout = async () => {
      entered.open();
      await finish.promise;
    };
    const first = f.service.checkout(f.payment.id, f.operationId);
    await entered.promise;
    const second = await f.service.checkout(f.payment.id, f.operationId);
    expect(second.state).toBe('RESERVED');
    expect(second.checkoutUrl).toBeUndefined();
    finish.open();
    const saved = await first;
    expect(f.provider.references).toHaveLength(1);
    expect(saved.attemptId).toBe(second.attemptId);
    expect(
      (await f.service.checkout(f.payment.id, f.operationId)).checkoutUrl,
    ).toBeUndefined();
  });
  it('conflicting operation/payment and replacement-operation retries cannot create another charge', async () => {
    const f = await fixture(),
      other = await fixture();
    await f.service.checkout(f.payment.id, f.operationId);
    await expect(
      f.service.checkout(other.payment.id, f.operationId),
    ).rejects.toThrow('CONFLICT');
    await expect(
      f.service.checkout(f.payment.id, randomUUID()),
    ).rejects.toThrow('CONFLICT');
    f.auth.owner = 'urn:test:collection:user-b';
    await expect(
      f.service.checkout(f.payment.id, randomUUID()),
    ).rejects.toThrow('CONFLICT');
    expect(f.provider.references).toHaveLength(1);
  });
  it('caller-scoped lookup isolates the same operation UUID in different owner namespaces', async () => {
    const a = await fixture(),
      b = await fixture();
    b.auth.owner = 'urn:test:collection:user-b';
    await a.service.checkout(a.payment.id, a.operationId);
    await b.service.checkout(b.payment.id, a.operationId);
    expect((await a.service.lookup(a.operationId))?.paymentId).toBe(
      a.payment.id,
    );
    expect((await b.service.lookup(a.operationId))?.paymentId).toBe(
      b.payment.id,
    );
    a.auth.owner = 'urn:test:collection:unknown';
    expect(await a.service.lookup(a.operationId)).toBeNull();
  });
  it('lost creation response keeps original ownership; no reference adoption from a callback or new create', async () => {
    const f = await fixture();
    f.provider.checkoutPending = true;
    const result = await f.service.checkout(f.payment.id, f.operationId);
    expect(result.state).toBe('RECOVERY_PENDING');
    await f.service.checkout(f.payment.id, f.operationId);
    await f.service.reconcile(f.operationId);
    expect(f.provider.statusCalls).toBe(0);
    expect(
      await f.service.receiveCallback(
        new TextEncoder().encode('synthetic-verified:paid'),
        {},
      ),
    ).toBeNull();
    expect(f.provider.references).toHaveLength(1);
    expect(
      (
        await db.onePaySandboxAttempt.findUniqueOrThrow({
          where: { id: result.attemptId },
        })
      ).providerTransactionId,
    ).toBeNull();
  });
  it('lost database acknowledgement recovers the committed provider binding without another external create', async () => {
    const f = await fixture(),
      actual = f.repository.acknowledged.bind(f.repository);
    const lost = jest
      .spyOn(f.repository, 'acknowledged')
      .mockImplementation(async (...args) => {
        await actual(...args);
        throw Error('Lost fixture commit ACK');
      });
    await expect(
      f.service.checkout(f.payment.id, f.operationId),
    ).rejects.toThrow('UNAVAILABLE');
    lost.mockRestore();
    expect((await f.service.lookup(f.operationId))?.state).toBe(
      'CHECKOUT_READY',
    );
    await f.service.checkout(f.payment.id, f.operationId);
    await f.service.reconcile(f.operationId);
    expect(f.provider.references).toHaveLength(1);
  });
  it('duplicate/concurrent callbacks and delayed callback statuses cannot duplicate receipts or undo collection', async () => {
    const f = await fixture();
    const original = await f.service.checkout(f.payment.id, f.operationId);
    await Promise.all(
      ['paid', 'pending', 'old-declined'].map((status) =>
        f.service.receiveCallback(
          new TextEncoder().encode('synthetic-verified:' + status),
          {},
        ),
      ),
    );
    f.provider.statusPending = true;
    await f.service.receiveCallback(
      new TextEncoder().encode('synthetic-verified:old-pending'),
      {},
    );
    expect(
      await db.onePaySandboxReceipt.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(1);
    expect(
      await db.onePaySandboxEvent.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(1);
    expect((await f.service.lookup(f.operationId))?.state).toBe('COLLECTED');
  });
  it('wrong amount sets a review gate without writing collection evidence or financial changes', async () => {
    const f = await fixture();
    const original = await f.service.checkout(f.payment.id, f.operationId);
    f.provider.amountOverride = 10000n;
    expect((await f.service.reconcile(f.operationId))?.reviewRequired).toBe(
      true,
    );
    expect(
      await db.onePaySandboxReceipt.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(0);
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: f.payment.id } }))
        .fundedAt,
    ).toBeNull();
  });
  it('missing callback proof and wrong merchant never reach status verification', async () => {
    const f = await fixture();
    await f.service.checkout(f.payment.id, f.operationId);
    await expect(
      f.service.receiveCallback(new TextEncoder().encode('forged'), {}),
    ).rejects.toThrow();
    const wrong = jest.spyOn(f.verifier, 'verify').mockResolvedValue({
      appId: 'different-app',
      transactionId: f.provider.transactionId,
    });
    await expect(
      f.service.receiveCallback(
        new TextEncoder().encode('synthetic-verified:paid'),
        {},
      ),
    ).rejects.toThrow();
    wrong.mockRestore();
    expect(f.provider.statusCalls).toBe(0);
  });
  it('post-commit disclosure denial preserves the original receipt for authorized recovery', async () => {
    const f = await fixture();
    const original = await f.service.checkout(f.payment.id, f.operationId);
    f.auth.denyDisclosure = true;
    await expect(f.service.reconcile(f.operationId)).rejects.toThrow(
      'UNAVAILABLE',
    );
    expect(
      await db.onePaySandboxReceipt.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(1);
    await expect(f.service.lookup(f.operationId)).rejects.toThrow();
    f.auth.denyDisclosure = false;
    expect((await f.service.lookup(f.operationId))?.state).toBe('COLLECTED');
    await f.service.reconcile(f.operationId);
    expect(
      await db.onePaySandboxEvent.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(1);
  });
  it('receipt/event failure rolls back the entire collection transaction', async () => {
    const f = await fixture();
    const original = await f.service.checkout(f.payment.id, f.operationId);
    await db.$executeRawUnsafe(
      `CREATE FUNCTION pay08_fixture_event_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture event failure'; END; $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER pay08_fixture_fail BEFORE INSERT ON "OnePaySandboxEvent" FOR EACH ROW EXECUTE FUNCTION pay08_fixture_event_failure()`,
    );
    try {
      await expect(f.service.reconcile(f.operationId)).rejects.toThrow();
      expect(
        await db.onePaySandboxReceipt.count({
          where: { attemptId: original.attemptId },
        }),
      ).toBe(0);
      expect((await f.service.lookup(f.operationId))?.state).toBe(
        'CHECKOUT_READY',
      );
    } finally {
      await db.$executeRawUnsafe(
        `DROP TRIGGER pay08_fixture_fail ON "OnePaySandboxEvent"`,
      );
      await db.$executeRawUnsafe(`DROP FUNCTION pay08_fixture_event_failure()`);
    }
    await f.service.reconcile(f.operationId);
    expect(
      await db.onePaySandboxReceipt.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(1);
  });
  it('database constraints protect original bindings and require atomic immutable evidence', async () => {
    const f = await fixture();
    const original = await f.service.checkout(f.payment.id, f.operationId);
    await expect(
      db.onePaySandboxAttempt.update({
        where: { id: original.attemptId },
        data: { appId: 'other-app' },
      }),
    ).rejects.toThrow();
    await expect(
      db.onePaySandboxAttempt.update({
        where: { id: original.attemptId },
        data: { state: 'COLLECTED', collectedAt: new Date() },
      }),
    ).rejects.toThrow();
    await f.service.reconcile(f.operationId);
    await expect(
      db.onePaySandboxReceipt.update({
        where: { attemptId: original.attemptId },
        data: { grossMinor: 1n },
      }),
    ).rejects.toThrow();
    await expect(
      db.onePaySandboxAttempt.delete({ where: { id: original.attemptId } }),
    ).rejects.toThrow();
  });
  it('sandbox quote follows the existing half-up commission rule without booking live revenue', async () => {
    const f = await fixture(false, 5n);
    const original = await f.service.checkout(f.payment.id, f.operationId);
    await f.service.reconcile(f.operationId);
    const journal = await db.onePaySandboxJournal.findUniqueOrThrow({
      where: { attemptId: original.attemptId },
    });
    expect(journal.commissionQuoteMinor).toBe(1n);
    expect(journal.netQuoteMinor).toBe(4n);
    await expect(
      db.onePaySandboxJournal.update({
        where: { attemptId: original.attemptId },
        data: { creditMinor: 4n },
      }),
    ).rejects.toThrow();
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: f.payment.id } }))
        .fundedAt,
    ).toBeNull();
  });
  it('journal failure rolls back receipt, event and collected transition atomically', async () => {
    const f = await fixture();
    const original = await f.service.checkout(f.payment.id, f.operationId);
    await db.$executeRawUnsafe(
      `CREATE FUNCTION onepay_fixture_journal_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Fixture journal failure'; END; $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER onepay_fixture_journal_failure BEFORE INSERT ON "OnePaySandboxJournal" FOR EACH ROW EXECUTE FUNCTION onepay_fixture_journal_failure()`,
    );
    try {
      await expect(f.service.reconcile(f.operationId)).rejects.toThrow();
      expect(
        await db.onePaySandboxReceipt.count({
          where: { attemptId: original.attemptId },
        }),
      ).toBe(0);
      expect(
        await db.onePaySandboxEvent.count({
          where: { attemptId: original.attemptId },
        }),
      ).toBe(0);
      expect((await f.service.lookup(f.operationId))?.state).toBe(
        'CHECKOUT_READY',
      );
    } finally {
      await db.$executeRawUnsafe(
        `DROP TRIGGER onepay_fixture_journal_failure ON "OnePaySandboxJournal"`,
      );
      await db.$executeRawUnsafe(
        `DROP FUNCTION onepay_fixture_journal_failure()`,
      );
    }
    await f.service.reconcile(f.operationId);
    expect(
      await db.onePaySandboxJournal.count({
        where: { attemptId: original.attemptId },
      }),
    ).toBe(1);
  });
  it.each(['operation', 'payment'] as const)(
    'revocation during an actual %s lock wait prevents checkout dispatch',
    async (lock) => {
      const f = await fixture(),
        locked = gate(),
        release = gate();
      const holder = db.$transaction(
        async (tx) => {
          if (lock === 'payment')
            await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${f.payment.id}::uuid FOR UPDATE`;
          else
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['onepay-sandbox', f.auth.owner, f.operationId])},0))::text`;
          locked.open();
          await release.promise;
        },
        { timeout: 15000 },
      );
      await locked.promise;
      const pending = f.service.checkout(f.payment.id, f.operationId);
      const failed = expect(pending).rejects.toThrow('UNAVAILABLE');
      let waiting = false;
      try {
        for (let i = 0; i < 100; i++) {
          const [row] = await db.$queryRaw<
            { waiting: boolean }[]
          >`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND pid<>pg_backend_pid()) AS waiting`;
          if (row.waiting) {
            waiting = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(waiting).toBe(true);
        f.auth.denied = true;
      } finally {
        release.open();
        await holder;
      }
      await failed;
      expect(f.provider.references).toHaveLength(0);
      expect(
        await db.onePaySandboxAttempt.count({
          where: { paymentId: f.payment.id },
        }),
      ).toBe(0);
    },
  );
  it('default authority blocks sandbox writes even with a synthetic enabled provider', async () => {
    const f = await fixture(),
      denied = new OnePayCollectionAuthority();
    const service = new OnePaySandboxCollectionService(
      new OnePayCollectionRepository(db, denied),
      denied,
      f.provider,
      new OnePayCallbackVerifier(),
    );
    await expect(service.checkout(f.payment.id, f.operationId)).rejects.toThrow(
      'UNAVAILABLE',
    );
    expect(f.provider.references).toHaveLength(0);
  });
});
