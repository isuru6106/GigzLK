import { evidenceFor } from './completion.fixture';
import 'dotenv/config';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { DatabaseService } from '../src/database.service';
import { PaymentRepository } from '../src/payments/payment.repository';
import { FixtureReleaseService as PaymentReleaseService } from './completion.fixture';
import * as releaseJournalFactory from '../src/payments/release-journal';
import { FixtureApprovalRepository as PaymentApprovalRepository } from './completion.fixture';
import { PaymentApprovalService } from '../src/payments/payment-approval.service';
import { SimulatedPayoutService } from '../src/payments/simulated-payout.service';
describe('Payment repository with PostgreSQL', () => {
  let database: DatabaseService;
  let repository: PaymentRepository;
  const executeFile = promisify(execFile);
  const schemaName = `payment_test_${randomUUID().replaceAll('-', '')}`;
  let originalDatabaseUrl: string | undefined;
  let schemaCreated = false;

  const assignmentId = randomUUID();
  const invalidAmountAssignmentId = randomUUID();

  beforeAll(async () => {
    originalDatabaseUrl = process.env.DATABASE_URL;

    if (
      !originalDatabaseUrl ||
      new URL(originalDatabaseUrl).pathname !== '/gigzlk_payment_test'
    ) {
      throw new Error('Payment integration tests require gigzlk_payment_test');
    }

    const url = new URL(originalDatabaseUrl);
    url.searchParams.set('schema', schemaName);
    url.searchParams.set('options', `-c search_path=${schemaName}`);
    process.env.DATABASE_URL = url.toString();

    database = new DatabaseService();
    await database.$connect();

    // This schema name contains only a fixed prefix and generated UUID.
    await database.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);
    schemaCreated = true;

    await executeFile(
      process.execPath,
      [
        resolve('node_modules/prisma/build/index.js'),
        'migrate',
        'deploy',
        '--config',
        './prisma7.config.ts',
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env },
        timeout: 60_000,
      },
    );

    const [location] = await database.$queryRaw<
      { active_schema: string | null }[]
    >`SELECT current_schema() AS active_schema`;

    expect(location.active_schema).toBe(schemaName);

    repository = new PaymentRepository(database);
  }, 90_000);

  afterAll(async () => {
    try {
      if (database && schemaCreated) {
        await database.$executeRawUnsafe(`DROP SCHEMA "${schemaName}" CASCADE`);
      }
    } finally {
      try {
        if (database) {
          await database.$disconnect();
        }
      } finally {
        if (originalDatabaseUrl === undefined) {
          delete process.env.DATABASE_URL;
        } else {
          process.env.DATABASE_URL = originalDatabaseUrl;
        }
      }
    }
  }, 30_000);

  it('preserves effective startup options across pooled connections and reads exact UTC instants', async () => {
    const savedUrl = process.env.DATABASE_URL,
      savedOptions = process.env.PGOPTIONS;
    try {
      for (const variant of ['duplicate', 'absent', 'empty', 'single']) {
        const url = new URL(savedUrl!);
        const effective =
          '-c search_path=' +
          schemaName +
          ' -c application_name=payment_timezone -c TimeZone=Asia/Colombo';
        process.env.PGOPTIONS =
          variant === 'single' || variant === 'duplicate'
            ? '-c search_path=ignored_environment'
            : '  ' + effective + '  ';
        if (variant === 'duplicate') {
          url.searchParams.set('options', '-c search_path=shadowed');
          url.searchParams.append('options', effective);
        } else if (variant === 'single')
          url.searchParams.set('options', effective);
        else if (variant === 'empty') url.searchParams.set('options', '');
        else url.searchParams.delete('options');
        process.env.DATABASE_URL = url.href;
        const pool = new DatabaseService();
        try {
          const sessions = await Promise.all(
            Array.from({ length: 3 }, () =>
              pool.$transaction(async (tx) => {
                const [row] = await tx.$queryRaw<
                  Array<{
                    zone: string;
                    schema: string;
                    app: string;
                    instant: Date;
                    pid: number;
                  }>
                >`SELECT current_setting('TimeZone') AS zone,current_schema() AS schema,current_setting('application_name') AS app,'2026-12-24T12:34:56.789Z'::timestamptz AS instant,pg_backend_pid() AS pid`;
                await tx.$queryRaw`SELECT 1 FROM pg_sleep(0.1)`;
                return row;
              }),
            ),
          );
          expect(new Set(sessions.map((s) => s.pid)).size).toBeGreaterThan(1);
          for (const row of sessions) {
            expect(row.zone).toBe('UTC');
            expect(row.schema).toBe(schemaName);
            expect(row.app).toBe('payment_timezone');
            expect(row.instant.toISOString()).toBe('2026-12-24T12:34:56.789Z');
          }
        } finally {
          await pool.$disconnect();
        }
      }
    } finally {
      if (savedUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = savedUrl;
      if (savedOptions === undefined) delete process.env.PGOPTIONS;
      else process.env.PGOPTIONS = savedOptions;
    }
  });

  it('preserves approval, hold and release instants without weakening held-payment eligibility', async () => {
    const payment = await repository.createForAssignment(randomUUID(), 10000);
    await repository.markFunded(payment.id);
    const caller = randomUUID(),
      approvals = new PaymentApprovalRepository(database);
    const key = {
      ownerScope: 'synthetic-timezone-fixture',
      holdReference: randomUUID(),
    };
    const createdAt = new Date('2026-12-24T12:34:56.789Z');
    const hold = await database.paymentHold.create({
      data: {
        ...key,
        paymentId: payment.id,
        binding: { fixture: 'timezone-only' },
        createdAt,
      },
    });
    expect(hold.createdAt.toISOString()).toBe(createdAt.toISOString());
    const funded = await database.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    await expect(
      approvals.approve(payment.id, caller, randomUUID(), funded.version),
    ).rejects.toThrow();
    const removedAt = new Date(createdAt.getTime() + 1000);
    const removed = await database.paymentHold.update({
      where: { ownerScope_holdReference: key },
      data: { removedAt },
    });
    expect(removed.removedAt?.toISOString()).toBe(removedAt.toISOString());
    await approvals.approve(payment.id, caller, randomUUID(), funded.version);
    await new PaymentReleaseService(database).release(
      payment.id,
      caller,
      randomUUID(),
    );
    const stored = await database.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    const [epochs] = await database.$queryRaw<
      Array<{ funded: number; approved: number; released: number }>
    >`SELECT (extract(epoch FROM "fundedAt")*1000)::float8 AS funded,(extract(epoch FROM "approvedAt")*1000)::float8 AS approved,(extract(epoch FROM "releasedAt")*1000)::float8 AS released FROM "Payment" WHERE id=${payment.id}::uuid`;
    expect(stored.fundedAt?.getTime()).toBe(epochs.funded);
    expect(stored.approvedAt?.getTime()).toBe(epochs.approved);
    expect(stored.releasedAt?.getTime()).toBe(epochs.released);
    const event = await database.outboxEvent.findFirstOrThrow({
      where: { aggregateId: payment.id },
    });
    expect(event.occurredAt.getTime()).toBe(stored.releasedAt?.getTime());
  });

  const fixturePath = process.env.MEMBER3_COMPLETION_FIXTURE;
  if (fixturePath) {
    it('rehearses Operations completion through Payment approval and release', async () => {
      const parsed: unknown = JSON.parse(readFileSync(fixturePath, 'utf8'));
      if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('Invalid completion fixture');
      }
      const fixture = {
        assignmentId: Reflect.get(parsed, 'assignmentId') as unknown,
        submissionId: Reflect.get(parsed, 'submissionId') as unknown,
        workerId: Reflect.get(parsed, 'workerId') as unknown,
        otherWorkerId: Reflect.get(parsed, 'otherWorkerId') as unknown,
        publisherId: Reflect.get(parsed, 'publisherId') as unknown,
        beforeApproval: Reflect.get(parsed, 'beforeApproval') as unknown,
        wrongWorkerApproved: Reflect.get(
          parsed,
          'wrongWorkerApproved',
        ) as unknown,
        approvedAt: Reflect.get(parsed, 'approvedAt') as unknown,
      };
      if (
        typeof fixture.assignmentId !== 'string' ||
        typeof fixture.submissionId !== 'string' ||
        typeof fixture.workerId !== 'string' ||
        typeof fixture.otherWorkerId !== 'string' ||
        typeof fixture.publisherId !== 'string' ||
        typeof fixture.beforeApproval !== 'boolean' ||
        typeof fixture.wrongWorkerApproved !== 'boolean' ||
        typeof fixture.approvedAt !== 'string'
      ) {
        throw new Error('Invalid completion fixture fields');
      }
      const publisherId = fixture.publisherId;
      const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
      for (const id of [
        fixture.assignmentId,
        fixture.submissionId,
        fixture.workerId,
        fixture.otherWorkerId,
        fixture.publisherId,
      ]) {
        expect(id).toMatch(uuid);
      }
      expect(fixture.otherWorkerId).not.toBe(fixture.workerId);
      expect(fixture.publisherId).not.toBe(fixture.workerId);
      expect(fixture.beforeApproval).toBe(false);
      expect(fixture.wrongWorkerApproved).toBe(false);
      expect(Number.isFinite(Date.parse(fixture.approvedAt))).toBe(true);

      const payment = await repository.createForAssignment(
        fixture.assignmentId,
        1_000_000,
      );
      expect(await repository.markFunded(payment.id)).toBe(true);
      const releases = new PaymentReleaseService(database);
      const releaseKey = randomUUID();
      const approvalKey = randomUUID();
      const fixtureToken = 'synthetic-rehearsal-session';
      let completionResult = fixture.beforeApproval;

      // Test-only bridge. Payment's current live port accepts an assignment ID only.
      const approvals = new PaymentApprovalService(
        {
          checkSession(token) {
            expect(token).toBe(fixtureToken);
            return Promise.resolve({ accountId: publisherId });
          },
        },
        {
          authorizeCompletion() {
            return Promise.resolve(true);
          },
          canReadPayment() {
            return Promise.resolve(false);
          },
          canApprovePayment(accountId, assignmentId) {
            return Promise.resolve(
              accountId === fixture.publisherId &&
                assignmentId === fixture.assignmentId,
            );
          },
        },
        {
          lookupEvidence(assignmentId) {
            return Promise.resolve(
              assignmentId === fixture.assignmentId && completionResult
                ? evidenceFor(assignmentId, publisherId)
                : null,
            );
          },
        },
        repository,
        new PaymentApprovalRepository(database),
      );

      await expect(
        approvals.approve(payment.id, fixtureToken, approvalKey),
      ).rejects.toMatchObject({ status: 409 });
      completionResult = fixture.wrongWorkerApproved;
      await expect(
        approvals.approve(payment.id, fixtureToken, approvalKey),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        releases.release(payment.id, fixture.publisherId, releaseKey),
      ).rejects.toThrow('Payment is not eligible for release');
      expect((await repository.findById(payment.id))?.approvedAt).toBeNull();

      completionResult = Number.isFinite(Date.parse(fixture.approvedAt));
      const approved = await approvals.approve(
        payment.id,
        fixtureToken,
        approvalKey,
      );
      expect(
        await approvals.approve(payment.id, fixtureToken, approvalKey),
      ).toEqual(approved);
      const journal = await releases.release(
        payment.id,
        fixture.publisherId,
        releaseKey,
      );
      expect(
        await releases.release(payment.id, fixture.publisherId, releaseKey),
      ).toEqual(journal);
      expect(journal.grossMinor).toBe(1_000_000n);
      expect(journal.commissionMinor).toBe(100_000n);
      expect(journal.netMinor).toBe(900_000n);
      const total = (side: 'DEBIT' | 'CREDIT') =>
        journal.entries
          .filter((entry) => entry.side === side)
          .reduce((sum, entry) => sum + entry.amountMinor, 0n);
      expect(total('DEBIT')).toBe(1_000_000n);
      expect(total('CREDIT')).toBe(total('DEBIT'));
      expect(
        await database.releaseJournal.count({
          where: { paymentId: payment.id },
        }),
      ).toBe(1);
      expect(
        await database.outboxEvent.count({
          where: { aggregateId: payment.id, eventType: 'PAYMENT_RELEASED' },
        }),
      ).toBe(1);
    });
  }
  it('saves and retrieves a payment with its initial state', async () => {
    const created = await repository.createForAssignment(
      assignmentId,
      1_000_000,
    );

    expect(created).toMatchObject({
      assignmentId,
      grossMinor: 1_000_000n,
      currency: 'LKR',
      fundedAt: null,
      approvedAt: null,
      releasedAt: null,
      holdActive: false,
      version: 0,
    });

    expect(await repository.findById(created.id)).toEqual(created);
    expect(await repository.findByAssignmentId(assignmentId)).toEqual(created);
  });

  it('rejects a second payment for the same assignment', async () => {
    const id = randomUUID();

    try {
      await repository.createForAssignment(id, 10_000);

      await expect(
        repository.createForAssignment(id, 10_000),
      ).rejects.toMatchObject({ code: 'P2002' });

      expect(
        await database.payment.count({ where: { assignmentId: id } }),
      ).toBe(1);
    } finally {
      await database.payment.deleteMany({
        where: { assignmentId: id },
      });
    }
  });

  it('rejects an invalid amount without saving a payment', async () => {
    await expect(
      repository.createForAssignment(invalidAmountAssignmentId, -100),
    ).rejects.toThrow();

    expect(
      await repository.findByAssignmentId(invalidAmountAssignmentId),
    ).toBeNull();
  });

  async function withPayment(
    run: (paymentId: string) => Promise<void>,
  ): Promise<void> {
    const payment = await repository.createForAssignment(
      randomUUID(),
      1_000_000,
    );

    await run(payment.id);
  }

  it('records simultaneous funding confirmations only once', async () => {
    await withPayment(async (paymentId) => {
      const results = await Promise.all([
        repository.markFunded(paymentId),
        repository.markFunded(paymentId),
      ]);

      expect(results.filter(Boolean)).toHaveLength(1);

      const funded = await repository.findById(paymentId);

      expect(funded?.fundedAt).toBeInstanceOf(Date);
      expect(funded?.version).toBe(1);

      expect(await repository.markFunded(paymentId)).toBe(false);

      const retried = await repository.findById(paymentId);

      expect(retried?.fundedAt).toEqual(funded?.fundedAt);
      expect(retried?.version).toBe(1);
    });
  });

  it('requires funding and records approval only once', async () => {
    await withPayment(async (paymentId) => {
      expect(await repository.markApproved(paymentId)).toBe(false);
      expect((await repository.findById(paymentId))?.version).toBe(0);

      expect(await repository.markFunded(paymentId)).toBe(true);
      expect(await repository.markApproved(paymentId)).toBe(true);

      const approved = await repository.findById(paymentId);

      expect(approved?.approvedAt).toBeInstanceOf(Date);
      expect(approved?.version).toBe(2);

      expect(await repository.markApproved(paymentId)).toBe(false);

      const retried = await repository.findById(paymentId);

      expect(retried?.approvedAt).toEqual(approved?.approvedAt);
      expect(retried?.version).toBe(2);
    });
  });

  it('blocks approval during a hold and allows it after clearing', async () => {
    await withPayment(async (paymentId) => {
      expect(await repository.markFunded(paymentId)).toBe(true);
      expect(await repository.setHold(paymentId, true)).toBe(true);
      expect(await repository.setHold(paymentId, true)).toBe(false);
      expect(await repository.markApproved(paymentId)).toBe(false);

      expect(await repository.setHold(paymentId, false)).toBe(true);
      expect(await repository.setHold(paymentId, false)).toBe(false);
      expect(await repository.markApproved(paymentId)).toBe(true);

      const payment = await repository.findById(paymentId);

      expect(payment?.holdActive).toBe(false);
      expect(payment?.version).toBe(4);
    });
  });

  it('does not change a released payment', async () => {
    await withPayment(async (paymentId) => {
      // Set up a released record for this test only.
      const timestamp = new Date();

      await database.payment.update({
        where: { id: paymentId },
        data: {
          fundedAt: timestamp,
          approvedAt: timestamp,
          releasedAt: timestamp,
        },
      });

      const before = await repository.findById(paymentId);

      expect(await repository.markFunded(paymentId)).toBe(false);
      expect(await repository.markApproved(paymentId)).toBe(false);
      expect(await repository.setHold(paymentId, true)).toBe(false);

      expect(await repository.findById(paymentId)).toEqual(before);
    });
  });

  it('does not create records for missing payment IDs', async () => {
    const paymentId = randomUUID();

    expect(await repository.markFunded(paymentId)).toBe(false);
    expect(await repository.markApproved(paymentId)).toBe(false);
    expect(await repository.setHold(paymentId, true)).toBe(false);
    expect(await repository.findById(paymentId)).toBeNull();
  });

  it('releases once for concurrent retries and persists the result', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      const service = new PaymentReleaseService(database);
      const key = randomUUID();

      const [first, second] = await Promise.all([
        service.release(paymentId, 'test-caller', key),
        service.release(paymentId, 'test-caller', key),
      ]);

      expect(first.id).toBe(second.id);
      expect(first.grossMinor).toBe(1_000_000n);
      expect(first.commissionMinor).toBe(100_000n);
      expect(first.netMinor).toBe(900_000n);
      expect(first.entries).toHaveLength(3);

      const debits = first.entries
        .filter((entry) => entry.side === 'DEBIT')
        .reduce((sum, entry) => sum + entry.amountMinor, 0n);

      const credits = first.entries
        .filter((entry) => entry.side === 'CREDIT')
        .reduce((sum, entry) => sum + entry.amountMinor, 0n);

      expect(debits).toBe(1_000_000n);
      expect(credits).toBe(debits);

      const payment = await repository.findById(paymentId);

      expect(payment?.releasedAt).toBeInstanceOf(Date);
      expect(payment?.version).toBe(3);

      // A fresh service instance retrieves the database result.
      const freshService = new PaymentReleaseService(database);
      const replay = await freshService.release(paymentId, 'test-caller', key);

      expect(replay).toEqual(first);
      const events = await database.outboxEvent.findMany({
        where: { aggregateId: paymentId },
      });

      // Concurrent requests and a later retry produce one durable event.
      expect(events).toHaveLength(1);

      const event = events[0];

      expect(event).toMatchObject({
        eventType: 'PAYMENT_RELEASED',
        schemaVersion: 1,
        producer: 'payment',
        aggregateId: paymentId,
        aggregateVersion: payment?.version,
        occurredAt: payment?.releasedAt,
        causationId: null,
        publishedAt: null,
        attempts: 0,
      });

      expect(event.eventId).toEqual(expect.any(String));
      expect(event.correlationId).toEqual(expect.any(String));

      expect(event.data).toEqual({
        paymentId,
        assignmentId: payment?.assignmentId,
        releaseJournalId: first.id,
        grossMinor: '1000000',
        commissionMinor: '100000',
        netMinor: '900000',
        currency: 'LKR',
        releasedAt: payment?.releasedAt?.toISOString(),
      });

      // Delivery metadata must not leak into the event's business payload.
      expect(() => JSON.stringify(event.data)).not.toThrow();

      expect(
        await database.releaseJournal.count({ where: { paymentId } }),
      ).toBe(1);
    });
  });

  it('rejects unfunded, unapproved and held payments without a journal', async () => {
    await withPayment(async (paymentId) => {
      const service = new PaymentReleaseService(database);
      const key = randomUUID();

      await expect(
        service.release(paymentId, 'test-caller', key),
      ).rejects.toThrow('not eligible');

      await repository.markFunded(paymentId);

      await expect(
        service.release(paymentId, 'test-caller', key),
      ).rejects.toThrow('not eligible');

      await repository.markApproved(paymentId);
      await repository.setHold(paymentId, true);

      await expect(
        service.release(paymentId, 'test-caller', key),
      ).rejects.toThrow('not eligible');

      expect((await repository.findById(paymentId))?.releasedAt).toBeNull();

      expect(
        await database.releaseJournal.count({ where: { paymentId } }),
      ).toBe(0);

      expect(
        await database.outboxEvent.count({
          where: { aggregateId: paymentId },
        }),
      ).toBe(0);
    });
  });

  it('rejects another release key and cross-payment key reuse', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      const service = new PaymentReleaseService(database);
      const key = randomUUID();

      await service.release(paymentId, 'test-caller', key);

      await expect(
        service.release(paymentId, 'test-caller', randomUUID()),
      ).rejects.toThrow('not eligible');

      await withPayment(async (otherPaymentId) => {
        await expect(
          service.release(otherPaymentId, 'test-caller', key),
        ).rejects.toThrow('another payment');

        expect(
          (await repository.findById(otherPaymentId))?.releasedAt,
        ).toBeNull();
      });
    });
  });

  it('rolls back release when a ledger entry is rejected', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      const before = await repository.findById(paymentId);
      const service = new PaymentReleaseService(database);
      const key = randomUUID();

      const journalSpy = jest
        .spyOn(releaseJournalFactory, 'createReleaseJournal')
        .mockReturnValue([
          {
            account: 'PROTECTED_FUNDS',
            side: 'DEBIT',
            amountMinor: 0,
            currency: 'LKR',
          },
          {
            account: 'WORKER_PAYABLE',
            side: 'CREDIT',
            amountMinor: 0,
            currency: 'LKR',
          },
        ]);

      try {
        await expect(
          service.release(paymentId, 'test-caller', key),
        ).rejects.toThrow();
      } finally {
        journalSpy.mockRestore();
      }

      // The earlier payment update must also have been rolled back.
      expect(await repository.findById(paymentId)).toEqual(before);

      expect(
        await database.releaseJournal.count({
          where: { paymentId },
        }),
      ).toBe(0);

      // The failed transaction must not consume the idempotency key.
      const released = await service.release(paymentId, 'test-caller', key);

      expect(released.paymentId).toBe(paymentId);
      expect(released.entries).toHaveLength(3);
      expect((await repository.findById(paymentId))?.releasedAt).toBeInstanceOf(
        Date,
      );
    });
  });
  it('rolls back payment and journal when the outbox insert fails', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      const before = await repository.findById(paymentId);
      const key = randomUUID();

      // Keep real PostgreSQL transactions, but simulate an outbox failure.
      const failingDatabase = database.$extends({
        query: {
          outboxEvent: {
            create() {
              throw new Error('Simulated outbox insert failure');
            },
          },
        },
      });

      // The extended client lacks Nest lifecycle methods in its type.
      // This cast is limited to this failure-injection test.
      const failingService = new PaymentReleaseService(
        failingDatabase as unknown as DatabaseService,
      );

      await expect(
        failingService.release(paymentId, 'test-caller', key),
      ).rejects.toThrow('Simulated outbox insert failure');

      expect(await repository.findById(paymentId)).toEqual(before);

      expect(
        await database.releaseJournal.count({
          where: { paymentId },
        }),
      ).toBe(0);

      expect(
        await database.outboxEvent.count({
          where: { aggregateId: paymentId },
        }),
      ).toBe(0);

      // A normal retry with the same key must still succeed.
      const service = new PaymentReleaseService(database);
      const journal = await service.release(paymentId, 'test-caller', key);

      expect(journal.paymentId).toBe(paymentId);
      expect((await repository.findById(paymentId))?.releasedAt).toBeInstanceOf(
        Date,
      );

      expect(
        await database.outboxEvent.count({
          where: { aggregateId: paymentId },
        }),
      ).toBe(1);
    });
  });
  it('rejects ledger updates, deletes and truncation', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      const service = new PaymentReleaseService(database);
      const key = randomUUID();
      const journal = await service.release(paymentId, 'test-caller', key);

      const immutableError = {
        code: 'P2010',
        meta: {
          driverAdapterError: expect.objectContaining({
            message: 'Release ledger records are immutable',
          }),
        },
      };

      await expect(
        database.$executeRaw`
          UPDATE "ReleaseJournal"
          SET "callerId" = 'changed'
          WHERE "id" = ${journal.id}::uuid
        `,
      ).rejects.toMatchObject(immutableError);

      await expect(
        database.$executeRaw`
          DELETE FROM "ReleaseJournal"
          WHERE "id" = ${journal.id}::uuid
        `,
      ).rejects.toMatchObject(immutableError);

      await expect(
        database.$executeRaw`
          UPDATE "LedgerEntry"
          SET "position" = "position"
          WHERE "journalId" = ${journal.id}::uuid
        `,
      ).rejects.toMatchObject(immutableError);

      await expect(
        database.$executeRaw`
          DELETE FROM "LedgerEntry"
          WHERE "journalId" = ${journal.id}::uuid
        `,
      ).rejects.toMatchObject(immutableError);

      await expect(
        database.$executeRaw`TRUNCATE TABLE "LedgerEntry"`,
      ).rejects.toMatchObject(immutableError);

      await expect(
        database.$executeRaw`
          TRUNCATE TABLE
            "ReleaseJournal",
            "LedgerEntry",
            "SimulatedPayout"
        `,
      ).rejects.toMatchObject(immutableError);

      expect(await service.release(paymentId, 'test-caller', key)).toEqual(
        journal,
      );
    });
  });
  it('rejects extra entries on an existing release journal', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      const service = new PaymentReleaseService(database);
      const key = randomUUID();
      const journal = await service.release(paymentId, 'test-caller', key);

      await expect(
        database.$executeRaw`
          INSERT INTO "LedgerEntry" (
            "id", "journalId", "position", "account",
            "side", "amountMinor", "currency"
          )
          VALUES (
            ${randomUUID()}::uuid,
            ${journal.id}::uuid,
            99,
            'WORKER_PAYABLE',
            'CREDIT',
            1,
            'LKR'
          )
        `,
      ).rejects.toMatchObject({
        code: 'P2010',
        meta: {
          driverAdapterError: expect.objectContaining({
            message: 'Release journal entries do not match journal amounts',
          }),
        },
      });

      expect(await service.release(paymentId, 'test-caller', key)).toEqual(
        journal,
      );
    });
  });
  it('rejects a journal without accounting entries', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);
      const fixturePayment = await database.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      const evidence = evidenceFor(fixturePayment.assignmentId);
      await database.paymentCompletionBinding.create({
        data: {
          paymentId,
          evidence: { ...evidence },
          workerAccountId: evidence.workerAccountId,
        },
      });
      const journalId = randomUUID();

      await expect(
        database.$executeRaw`
          INSERT INTO "ReleaseJournal" (
            "id", "paymentId", "callerId", "idempotencyKey",
            "grossMinor", "commissionMinor", "netMinor", "currency"
          )
          VALUES (
            ${journalId}::uuid,
            ${paymentId}::uuid,
            'test-caller',
            ${randomUUID()},
            1000000,
            100000,
            900000,
            'LKR'
          )
        `,
      ).rejects.toMatchObject({
        code: 'P2010',
        meta: {
          driverAdapterError: expect.objectContaining({
            message: 'Release journal entries do not match journal amounts',
          }),
        },
      });

      expect(
        await database.releaseJournal.findUnique({
          where: { id: journalId },
        }),
      ).toBeNull();
    });
  });
  it('releases with two entries when commission rounds to zero', async () => {
    const payment = await repository.createForAssignment(randomUUID(), 4);

    await repository.markFunded(payment.id);
    await repository.markApproved(payment.id);

    const service = new PaymentReleaseService(database);
    const key = randomUUID();
    const journal = await service.release(payment.id, 'test-caller', key);

    expect(journal.grossMinor).toBe(4n);
    expect(journal.commissionMinor).toBe(0n);
    expect(journal.netMinor).toBe(4n);

    expect(journal.entries).toMatchObject([
      {
        position: 0,
        account: 'PROTECTED_FUNDS',
        side: 'DEBIT',
        amountMinor: 4n,
        currency: 'LKR',
      },
      {
        position: 1,
        account: 'WORKER_PAYABLE',
        side: 'CREDIT',
        amountMinor: 4n,
        currency: 'LKR',
      },
    ]);

    expect(await service.release(payment.id, 'test-caller', key)).toEqual(
      journal,
    );
  });
  it('approves once for concurrent retries and preserves the response', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);

      const funded = await repository.findById(paymentId);

      if (!funded) {
        throw new Error('Expected payment fixture');
      }

      const approvals = new PaymentApprovalRepository(database);
      const callerId = randomUUID();
      const key = randomUUID();

      const [first, second] = await Promise.all([
        approvals.approve(paymentId, callerId, key, funded.version),
        approvals.approve(paymentId, callerId, key, funded.version),
      ]);

      expect(second).toEqual(first);

      const approved = await repository.findById(paymentId);

      expect(approved?.approvedAt).toBeInstanceOf(Date);
      expect(approved?.version).toBe(funded.version + 1);

      expect(
        await database.paymentApprovalRequest.count({
          where: { callerId, idempotencyKey: key },
        }),
      ).toBe(1);

      // Change current state, then verify retry returns the original snapshot.
      await repository.setHold(paymentId, true);

      const freshApprovals = new PaymentApprovalRepository(database);

      expect(
        await freshApprovals.approve(paymentId, callerId, key, funded.version),
      ).toEqual(first);
    });
  });

  it('rejects approval key reuse for another payment', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);

      const funded = await repository.findById(paymentId);

      if (!funded) {
        throw new Error('Expected payment fixture');
      }

      const approvals = new PaymentApprovalRepository(database);
      const callerId = randomUUID();
      const key = randomUUID();

      await approvals.approve(paymentId, callerId, key, funded.version);

      await withPayment(async (otherPaymentId) => {
        await expect(
          approvals.approve(otherPaymentId, callerId, key, 0),
        ).rejects.toMatchObject({
          code: 'IDEMPOTENCY_CONFLICT',
        });

        expect(
          (await repository.findById(otherPaymentId))?.approvedAt,
        ).toBeNull();
      });
    });
  });

  it('rolls back approval when saving the retry record fails', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);

      const before = await repository.findById(paymentId);

      if (!before) {
        throw new Error('Expected payment fixture');
      }

      const callerId = randomUUID();
      const key = randomUUID();

      const failingDatabase = database.$extends({
        query: {
          paymentApprovalRequest: {
            create() {
              throw new Error('Simulated approval record failure');
            },
          },
        },
      });

      const approvals = new PaymentApprovalRepository(
        failingDatabase as unknown as DatabaseService,
      );

      await expect(
        approvals.approve(paymentId, callerId, key, before.version),
      ).rejects.toThrow('Simulated approval record failure');

      expect(await repository.findById(paymentId)).toEqual(before);

      expect(
        await database.paymentApprovalRequest.count({
          where: { callerId, idempotencyKey: key },
        }),
      ).toBe(0);

      const normalApprovals = new PaymentApprovalRepository(database);

      await normalApprovals.approve(paymentId, callerId, key, before.version);

      expect((await repository.findById(paymentId))?.approvedAt).toBeInstanceOf(
        Date,
      );
    });
  });
  it.each(['SUCCEEDED', 'FAILED'] as const)(
    'records a simulated payout as %s and preserves its retry result',
    async (outcome) => {
      await withPayment(async (paymentId) => {
        await repository.markFunded(paymentId);
        await repository.markApproved(paymentId);

        const releases = new PaymentReleaseService(database);
        const journal = await releases.release(
          paymentId,
          'test-caller',
          randomUUID(),
        );

        const service = new SimulatedPayoutService(database);
        const key = randomUUID();

        const [first, second] = await Promise.all([
          service.simulate(paymentId, 'test-caller', key, outcome),
          service.simulate(paymentId, 'test-caller', key, outcome),
        ]);

        expect(second).toEqual(first);
        expect(first).toMatchObject({
          simulated: true,
          paymentId,
          releaseJournalId: journal.id,
          netMinor: journal.netMinor.toString(),
          currency: 'LKR',
          status: outcome,
        });

        const stored = await database.simulatedPayout.findUniqueOrThrow({
          where: { paymentId },
        });

        expect(stored.status).toBe(outcome);
        expect(stored.netMinor).toBe(journal.netMinor);
        expect(stored.completedAt).toBeInstanceOf(Date);

        expect(
          await database.simulatedPayoutRequest.count({
            where: { callerId: 'test-caller', idempotencyKey: key },
          }),
        ).toBe(1);

        const payment = await repository.findById(paymentId);
        expect(payment?.version).toBe(4);

        const events = await database.outboxEvent.findMany({
          where: {
            aggregateId: paymentId,
            eventType: `SIMULATED_PAYOUT_${outcome}`,
          },
        });

        expect(events).toHaveLength(1);
        expect(events[0].aggregateVersion).toBe(payment?.version);
        expect(events[0].data).toEqual(first);

        const freshService = new SimulatedPayoutService(database);

        expect(
          await freshService.simulate(paymentId, 'test-caller', key, outcome),
        ).toEqual(first);

        expect(
          await releases.release(
            paymentId,
            'test-caller',
            journal.idempotencyKey,
          ),
        ).toEqual(journal);
      });
    },
  );

  it('rejects simulated payout before release', async () => {
    await withPayment(async (paymentId) => {
      const before = await repository.findById(paymentId);
      const service = new SimulatedPayoutService(database);

      await expect(
        service.simulate(paymentId, 'test-caller', randomUUID(), 'SUCCEEDED'),
      ).rejects.toThrow('not eligible');

      expect(await repository.findById(paymentId)).toEqual(before);
      expect(
        await database.simulatedPayout.count({ where: { paymentId } }),
      ).toBe(0);
      expect(
        await database.simulatedPayoutRequest.count({ where: { paymentId } }),
      ).toBe(0);
    });
  });

  it('rejects changed payout outcomes, payment binding and new terminal requests', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      await new PaymentReleaseService(database).release(
        paymentId,
        'test-caller',
        randomUUID(),
      );

      const service = new SimulatedPayoutService(database);
      const key = randomUUID();

      await service.simulate(paymentId, 'test-caller', key, 'FAILED');

      await expect(
        service.simulate(paymentId, 'test-caller', key, 'SUCCEEDED'),
      ).rejects.toThrow('idempotency conflict');

      await expect(
        service.simulate(paymentId, 'test-caller', randomUUID(), 'SUCCEEDED'),
      ).rejects.toThrow('already completed');

      await withPayment(async (otherPaymentId) => {
        await expect(
          service.simulate(otherPaymentId, 'test-caller', key, 'FAILED'),
        ).rejects.toThrow('idempotency conflict');
      });

      expect(
        (
          await database.simulatedPayout.findUniqueOrThrow({
            where: { paymentId },
          })
        ).status,
      ).toBe('FAILED');
    });
  });

  it('rolls back simulated payout when its outbox insert fails', async () => {
    await withPayment(async (paymentId) => {
      await repository.markFunded(paymentId);
      await repository.markApproved(paymentId);

      await new PaymentReleaseService(database).release(
        paymentId,
        'test-caller',
        randomUUID(),
      );

      const before = await repository.findById(paymentId);
      const key = randomUUID();

      const failingDatabase = database.$extends({
        query: {
          outboxEvent: {
            create() {
              throw new Error('Simulated payout outbox failure');
            },
          },
        },
      });

      const failingService = new SimulatedPayoutService(
        failingDatabase as unknown as DatabaseService,
      );

      await expect(
        failingService.simulate(paymentId, 'test-caller', key, 'SUCCEEDED'),
      ).rejects.toThrow('Simulated payout outbox failure');

      expect(await repository.findById(paymentId)).toEqual(before);

      expect(
        await database.simulatedPayout.count({ where: { paymentId } }),
      ).toBe(0);

      expect(
        await database.simulatedPayoutRequest.count({ where: { paymentId } }),
      ).toBe(0);

      expect(
        await database.outboxEvent.count({
          where: {
            aggregateId: paymentId,
            eventType: 'SIMULATED_PAYOUT_SUCCEEDED',
          },
        }),
      ).toBe(0);

      await new SimulatedPayoutService(database).simulate(
        paymentId,
        'test-caller',
        key,
        'SUCCEEDED',
      );
    });
  });
});
