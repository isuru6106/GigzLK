import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { DatabaseService } from '../src/database.service';
import {
  PaymentHoldService,
  type HoldCommand,
} from '../src/payments/payment-hold.service';
import {
  PaymentHoldAuthority,
  type HoldAuthorizationStage,
  type HoldPrincipal,
} from '../src/payments/payment-hold.authority';
import { FixtureReleaseService as PaymentReleaseService } from './completion.fixture';
import { PaymentRepository } from '../src/payments/payment.repository';
import { FixtureApprovalRepository as PaymentApprovalRepository } from './completion.fixture';
import { SimulatedPayoutService } from '../src/payments/simulated-payout.service';
import { toPaymentResponse } from '../src/payments/payment-response';

jest.setTimeout(30000);

// Synthetic authority only; runtime's registered adapter always denies.
class SyntheticAuthority extends PaymentHoldAuthority {
  owner = 'urn:test:service:dispute';
  denyDisclosure = false;
  checks: HoldAuthorizationStage[] = [];
  onCheck: (stage: HoldAuthorizationStage) => Promise<void> = () =>
    Promise.resolve();
  override admit(): Promise<HoldPrincipal> {
    return Promise.resolve({ serviceId: this.owner });
  }
  override async check(
    _principal: HoldPrincipal,
    stage: HoldAuthorizationStage,
  ): Promise<void> {
    void _principal;
    this.checks.push(stage);
    await this.onCheck(stage);
  }
  override disclose(): Promise<void> {
    return this.denyDisclosure
      ? Promise.reject(new Error('DISCLOSURE_DENIED'))
      : Promise.resolve();
  }
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('owned Payment holds against disposable PostgreSQL', () => {
  const db = new DatabaseService();
  const repository = new PaymentRepository(db);
  const releases = new PaymentReleaseService(db);
  let auth: SyntheticAuthority;
  let service: PaymentHoldService;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      url.pathname !== '/gigzlk_payment_test' ||
      !['127.0.0.1', 'localhost'].includes(url.hostname)
    ) {
      throw new Error(
        'Requires isolated loopback gigzlk_payment_test database',
      );
    }
    await db.$connect();
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  async function fixture(legacy = false, approved = true) {
    auth = new SyntheticAuthority();
    service = new PaymentHoldService(db, auth);
    const payment = await db.payment.create({
      data: {
        assignmentId: randomUUID(),
        grossMinor: 10000n,
        fundedAt: new Date(),
        approvedAt: approved ? new Date() : null,
        holdActive: legacy,
      },
    });
    const command: HoldCommand = {
      operationId: randomUUID(),
      action: 'PLACE',
      holdReference: randomUUID(),
      paymentId: payment.id,
      assignmentId: payment.assignmentId,
      contractId: randomUUID(),
      assignmentRevision: 1,
      acceptedContractRevision: 1,
      disputeId: randomUUID(),
      decisionId: null,
    };
    return { payment, command };
  }

  function removal(command: HoldCommand): HoldCommand {
    return {
      ...command,
      operationId: randomUUID(),
      action: 'REMOVE',
      decisionId: randomUUID(),
    };
  }

  it('recovers identical placement across service recreation without another effect', async () => {
    const { command } = await fixture();
    const first = await service.submit(command);
    expect(
      await new PaymentHoldService(db, auth).submit({
        ...command,
        paymentId: command.paymentId.toUpperCase(),
      }),
    ).toEqual(first);
    expect(await service.lookup(command.operationId)).toEqual(first);
    expect(
      await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
    ).toBe(1);
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: command.paymentId } }))
        .version,
    ).toBe(1);
  });

  it('isolates same operation/reference identities by verified owner', async () => {
    const { command } = await fixture();
    await service.submit(command);
    const other = new SyntheticAuthority();
    other.owner = 'urn:test:service:other';
    const otherService = new PaymentHoldService(db, other);
    expect(await otherService.lookup(command.operationId)).toBeNull();
    expect(await otherService.submit(removal(command))).toMatchObject({
      outcome: 'HOLD_NOT_FOUND',
    });
    expect(await otherService.submit(command)).toMatchObject({
      outcome: 'PLACED',
    });
    expect(
      await db.paymentHold.count({
        where: { paymentId: command.paymentId, removedAt: null },
      }),
    ).toBe(2);
  });

  it('rejects changed operation binding including action, decision and distinct revisions', async () => {
    const { command } = await fixture();
    await service.submit(command);
    for (const change of [
      { action: 'REMOVE' as const },
      { disputeId: randomUUID() },
      { decisionId: randomUUID() },
      { assignmentRevision: 2 },
      { acceptedContractRevision: 2 },
      { contractId: randomUUID() },
      { holdReference: randomUUID() },
    ]) {
      await expect(service.submit({ ...command, ...change })).rejects.toThrow(
        'OPERATION_BINDING_CONFLICT',
      );
    }
  });

  it('rejects reference rebinding to another payment, case, contract or placement decision', async () => {
    const { command } = await fixture();
    await service.submit(command);
    const next = await db.payment.create({
      data: { assignmentId: randomUUID(), grossMinor: 1000n },
    });
    for (const change of [
      { disputeId: randomUUID() },
      { contractId: randomUUID() },
      { decisionId: randomUUID() },
      { paymentId: next.id, assignmentId: next.assignmentId },
    ]) {
      await expect(
        service.submit({ ...command, operationId: randomUUID(), ...change }),
      ).rejects.toThrow('HOLD_BINDING_CONFLICT');
    }
  });

  it('removes exactly one hold, preserves the other, and returns saved removal outcomes', async () => {
    const { command } = await fixture();
    const second = {
      ...command,
      operationId: randomUUID(),
      holdReference: randomUUID(),
      disputeId: randomUUID(),
    };
    await service.submit(command);
    await service.submit(second);
    const remove = removal(command),
      result = await service.submit(remove);
    expect(result).toMatchObject({ outcome: 'REMOVED', paymentVersion: 3 });
    expect(await service.submit(remove)).toEqual(result);
    expect(await service.submit(removal(command))).toMatchObject({
      outcome: 'ALREADY_REMOVED',
      paymentVersion: 3,
    });
    await expect(
      releases.release(command.paymentId, 'test', randomUUID()),
    ).rejects.toThrow('not eligible');
    expect(
      await db.releaseJournal.count({
        where: { paymentId: command.paymentId },
      }),
    ).toBe(0);
  });

  it('unknown removal creates no hold tombstone and does not suppress a later placement', async () => {
    const { command } = await fixture();
    const remove = removal(command);
    const unknown = await service.submit(remove);
    expect(unknown).toMatchObject({
      outcome: 'HOLD_NOT_FOUND',
      paymentVersion: 0,
    });
    expect(
      await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
    ).toBe(0);
    await service.submit(command);
    expect(await service.submit(remove)).toEqual(unknown);
    expect(
      await db.paymentHold.count({
        where: { paymentId: command.paymentId, removedAt: null },
      }),
    ).toBe(1);
  });

  it('does not reactivate removed references even with a new operation', async () => {
    const { command } = await fixture();
    const placed = await service.submit(command);
    await service.submit(removal(command));
    expect(await service.submit(command)).toEqual(placed);
    expect(
      await service.submit({ ...command, operationId: randomUUID() }),
    ).toMatchObject({ outcome: 'HOLD_REMOVED' });
    expect(
      await db.paymentHold.count({
        where: { paymentId: command.paymentId, removedAt: null },
      }),
    ).toBe(0);
    expect(
      await service.submit({
        ...command,
        operationId: randomUUID(),
        holdReference: randomUUID(),
      }),
    ).toMatchObject({ outcome: 'PLACED' });
  });

  it('serializes concurrent identical placements and conflicting same-ID bindings', async () => {
    const { command } = await fixture();
    const identical = await Promise.all([
      service.submit(command),
      service.submit(command),
    ]);
    expect(identical[0]).toEqual(identical[1]);
    const newCommand = {
      ...command,
      operationId: randomUUID(),
      holdReference: randomUUID(),
    };
    const results = await Promise.allSettled([
      service.submit(newCommand),
      service.submit({ ...newCommand, disputeId: randomUUID() }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('serializes different operations using the same reference across payments', async () => {
    const { command } = await fixture();
    const other = await db.payment.create({
      data: { assignmentId: randomUUID(), grossMinor: 1000n },
    });
    const results = await Promise.allSettled([
      service.submit(command),
      service.submit({
        ...command,
        operationId: randomUUID(),
        paymentId: other.id,
        assignmentId: other.assignmentId,
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await db.paymentHold.count({
        where: { ownerScope: auth.owner, holdReference: command.holdReference },
      }),
    ).toBe(1);
  });

  it('concurrent removal operations change the hold only once', async () => {
    const { command } = await fixture();
    await service.submit(command);
    const results = await Promise.all([
      service.submit(removal(command)),
      service.submit(removal(command)),
    ]);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ outcome: 'REMOVED' }),
        expect.objectContaining({ outcome: 'ALREADY_REMOVED' }),
      ]),
    );
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: command.paymentId } }))
        .version,
    ).toBe(2);
  });

  it('placement/removal race has only serialized outcomes and never reactivates', async () => {
    const { command } = await fixture();
    const results = await Promise.all([
      service.submit(command),
      service.submit(removal(command)),
    ]);
    expect(results[0]).toMatchObject({ outcome: 'PLACED' });
    const removalOutcome = (results[1] as { outcome: string }).outcome;
    expect(['REMOVED', 'HOLD_NOT_FOUND']).toContain(removalOutcome);
    const hold = await db.paymentHold.findUniqueOrThrow({
      where: {
        ownerScope_holdReference: {
          ownerScope: auth.owner,
          holdReference: command.holdReference,
        },
      },
    });
    expect(hold.removedAt !== null).toBe(removalOutcome === 'REMOVED');
  });

  it('a committed legacy block survives owned removal and blocks release', async () => {
    const { command } = await fixture(true);
    await service.submit(command);
    await service.submit(removal(command));
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: command.paymentId } }))
        .holdActive,
    ).toBe(true);
    await expect(
      releases.release(command.paymentId, 'test', randomUUID()),
    ).rejects.toThrow('not eligible');
  });

  it('legacy setter cannot clear an owned restriction; read projection and approval see it', async () => {
    const { command, payment } = await fixture(false, false);
    await service.submit(command);
    expect(await repository.setHold(payment.id, false)).toBe(false);
    expect(
      toPaymentResponse((await repository.findById(payment.id))!),
    ).toMatchObject({ holdActive: true });
    expect(await repository.markApproved(payment.id)).toBe(false);
    await expect(
      new PaymentApprovalRepository(db).approve(
        payment.id,
        randomUUID(),
        randomUUID(),
        1,
      ),
    ).rejects.toThrow('PAYMENT_STATE_CONFLICT');
    await expect(
      new SimulatedPayoutService(db).simulate(
        payment.id,
        'test',
        randomUUID(),
        'SUCCEEDED',
      ),
    ).rejects.toThrow('not eligible');
  });

  it('hold wins a controlled race and blocks the waiting release', async () => {
    const { command } = await fixture();
    const entered = gate(),
      unblock = gate();
    auth.onCheck = async (stage) => {
      if (stage === 'mutation') {
        entered.open();
        await unblock.promise;
      }
    };
    const placing = service.submit(command);
    await entered.promise;
    const releasing = releases.release(command.paymentId, 'test', randomUUID());
    const rejected = expect(releasing).rejects.toThrow('not eligible');
    unblock.open();
    await placing;
    await rejected;
  });

  it('committed release rejects a later hold and preserves journal/outbox atomicity', async () => {
    const { command } = await fixture();
    await releases.release(command.paymentId, 'test', randomUUID());
    expect(await service.submit(command)).toMatchObject({
      outcome: 'PAYMENT_RELEASED',
    });
    expect(
      await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
    ).toBe(0);
    expect(
      await db.releaseJournal.count({
        where: { paymentId: command.paymentId },
      }),
    ).toBe(1);
    expect(
      await db.outboxEvent.count({
        where: {
          aggregateId: command.paymentId,
          eventType: 'PAYMENT_RELEASED',
        },
      }),
    ).toBe(1);
  });

  it('release wins a controlled concurrent race and the waiting hold cannot freeze it', async () => {
    const { command } = await fixture();
    const held = gate(),
      unblock = gate();
    // Test-only trigger pauses release after it owns the Payment row lock.
    await db.$executeRawUnsafe(
      'CREATE FUNCTION test_pause_release() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(714001); RETURN NEW; END; $$',
    );
    await db.$executeRawUnsafe(
      'CREATE TRIGGER test_pause_release BEFORE UPDATE ON "Payment" FOR EACH ROW WHEN (OLD.id = \'' +
        command.paymentId +
        '\' AND OLD."releasedAt" IS NULL AND NEW."releasedAt" IS NOT NULL) EXECUTE FUNCTION test_pause_release()',
    );
    const blocker = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(714001)::text`;
        held.open();
        await unblock.promise;
      },
      { timeout: 15000 },
    );
    await held.promise;
    const releasing = releases.release(command.paymentId, 'test', randomUUID());
    // Attach error handling immediately while observing the database barrier.
    const released = releasing.then(
      (value) => ({ value, error: null }),
      (error: unknown) => ({ value: null, error }),
    );
    try {
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        const rows = await db.$queryRaw<
          { n: bigint }[]
        >`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'`;
        if (rows[0].n > 0n) {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      const placing = service.submit(command);
      unblock.open();
      await blocker;
      expect((await released).error).toBeNull();
      expect(await placing).toMatchObject({ outcome: 'PAYMENT_RELEASED' });
      expect(
        await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
      ).toBe(0);
    } finally {
      unblock.open();
      await blocker;
      await released;
      await db.$executeRawUnsafe(
        'DROP TRIGGER test_pause_release ON "Payment"',
      );
      await db.$executeRawUnsafe('DROP FUNCTION test_pause_release()');
    }
  });

  it('current denial at each authorization boundary prevents new effects', async () => {
    for (const denied of [
      'admission',
      'operation-lock',
      'payment-lock',
      'mutation',
    ] as const) {
      const { command } = await fixture();
      auth.onCheck = (stage) =>
        stage === denied
          ? Promise.reject(new Error('CURRENT_DENIAL'))
          : Promise.resolve();
      await expect(service.submit(command)).rejects.toThrow('CURRENT_DENIAL');
      expect(
        await db.paymentHoldOperation.count({
          where: { operationId: command.operationId },
        }),
      ).toBe(0);
      expect(
        await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
      ).toBe(0);
    }
  });

  it('post-commit disclosure denial preserves original operation for authorized recovery', async () => {
    const { command } = await fixture();
    auth.denyDisclosure = true;
    await expect(service.submit(command)).rejects.toThrow('DISCLOSURE_DENIED');
    expect(
      await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
    ).toBe(1);
    await expect(service.lookup(command.operationId)).rejects.toThrow(
      'DISCLOSURE_DENIED',
    );
    auth.denyDisclosure = false;
    auth.onCheck = (stage) =>
      stage === 'mutation'
        ? Promise.reject(new Error('NO_NEW_MUTATION'))
        : Promise.resolve();
    expect(
      await new PaymentHoldService(db, auth).submit(command),
    ).toMatchObject({ outcome: 'PLACED', paymentVersion: 1 });
  });

  it('fault between hold writes and operation persistence rolls back everything', async () => {
    const { command } = await fixture();
    // A temporary test-only database constraint fails the final insert.
    await db.$executeRawUnsafe(
      'ALTER TABLE "PaymentHoldOperation" ADD CONSTRAINT test_operation_failure CHECK ("operationId" <> \'Name\')'.replace(
        'Name',
        command.operationId,
      ),
    );
    try {
      await expect(service.submit(command)).rejects.toThrow();
      expect(
        await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
      ).toBe(0);
      expect(
        (
          await db.payment.findUniqueOrThrow({
            where: { id: command.paymentId },
          })
        ).version,
      ).toBe(0);
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "PaymentHoldOperation" DROP CONSTRAINT test_operation_failure',
      );
    }
  });

  it('database prevents reference rebinding/reactivation and operation history edits', async () => {
    const { command } = await fixture();
    await service.submit(command);
    await service.submit(removal(command));
    const key = {
      ownerScope: auth.owner,
      holdReference: command.holdReference,
    };
    await expect(
      db.paymentHold.update({
        where: { ownerScope_holdReference: key },
        data: { removedAt: null },
      }),
    ).rejects.toThrow();
    await expect(
      db.paymentHoldOperation.delete({
        where: {
          ownerScope_operationId: {
            ownerScope: auth.owner,
            operationId: command.operationId,
          },
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.$executeRawUnsafe('TRUNCATE "PaymentHoldOperation"'),
    ).rejects.toThrow();
  });

  it('bounded serialization exhaustion rolls back and revalidates each same-identity attempt', async () => {
    const { command } = await fixture();
    await db.$executeRawUnsafe(
      "CREATE FUNCTION test_hold_serialization_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'test serialization conflict'; END; $$",
    );
    await db.$executeRawUnsafe(
      'CREATE TRIGGER test_hold_serialization_failure BEFORE INSERT ON "PaymentHoldOperation" FOR EACH ROW EXECUTE FUNCTION test_hold_serialization_failure()',
    );
    try {
      await expect(service.submit(command)).rejects.toThrow();
      expect(auth.checks.filter((stage) => stage === 'mutation')).toHaveLength(
        3,
      );
      expect(
        auth.checks.filter((stage) => stage === 'operation-lock'),
      ).toHaveLength(3);
      expect(
        await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
      ).toBe(0);
      expect(
        await db.paymentHoldOperation.count({
          where: { operationId: command.operationId },
        }),
      ).toBe(0);
      expect(
        (
          await db.payment.findUniqueOrThrow({
            where: { id: command.paymentId },
          })
        ).version,
      ).toBe(0);
    } finally {
      await db.$executeRawUnsafe(
        'DROP TRIGGER test_hold_serialization_failure ON "PaymentHoldOperation"',
      );
      await db.$executeRawUnsafe(
        'DROP FUNCTION test_hold_serialization_failure()',
      );
    }
    expect(await service.submit(command)).toMatchObject({
      outcome: 'PLACED',
      paymentVersion: 1,
    });
  });

  it('default runtime authority denies submit and lookup before storage access', async () => {
    const { command } = await fixture();
    const denied = new PaymentHoldService(db, new PaymentHoldAuthority());
    await expect(denied.submit(command)).rejects.toThrow(
      'HOLD_AUTHORITY_UNAVAILABLE',
    );
    await expect(denied.lookup(command.operationId)).rejects.toThrow(
      'HOLD_AUTHORITY_UNAVAILABLE',
    );
    expect(
      await db.paymentHoldOperation.count({
        where: { operationId: command.operationId },
      }),
    ).toBe(0);
  });

  it('concurrent identical removals recover one saved outcome with action separation', async () => {
    const { command } = await fixture();
    await service.submit(command);
    const remove = removal(command);
    const results = await Promise.all([
      service.submit(remove),
      service.submit(remove),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({ outcome: 'REMOVED', paymentVersion: 2 });
    expect(
      await db.paymentHoldOperation.count({
        where: { ownerScope: auth.owner, operationId: remove.operationId },
      }),
    ).toBe(1);
    await expect(
      service.submit({ ...remove, action: 'PLACE' }),
    ).rejects.toThrow('OPERATION_BINDING_CONFLICT');
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: command.paymentId } }))
        .version,
    ).toBe(2);
  });

  it('removing the last hold does not release funds or establish missing approval', async () => {
    const { command } = await fixture(false, false);
    await service.submit(command);
    await service.submit(removal(command));
    const payment = await db.payment.findUniqueOrThrow({
      where: { id: command.paymentId },
    });
    expect(payment.releasedAt).toBeNull();
    expect(payment.approvedAt).toBeNull();
    expect(
      await db.releaseJournal.count({ where: { paymentId: payment.id } }),
    ).toBe(0);
    expect(
      await db.outboxEvent.count({ where: { aggregateId: payment.id } }),
    ).toBe(0);
    expect(
      await db.simulatedPayout.count({ where: { paymentId: payment.id } }),
    ).toBe(0);
    await expect(
      releases.release(payment.id, 'test', randomUUID()),
    ).rejects.toThrow('not eligible');
  });

  it('outcome-write failure rolls back removal without clearing the original hold', async () => {
    const { command } = await fixture();
    await service.submit(command);
    const remove = removal(command);
    await db.$executeRawUnsafe(
      'ALTER TABLE "PaymentHoldOperation" ADD CONSTRAINT test_removal_failure CHECK ("operationId" <> \'' +
        remove.operationId +
        "')",
    );
    try {
      await expect(service.submit(remove)).rejects.toThrow();
      expect(
        await db.paymentHold.findUnique({
          where: {
            ownerScope_holdReference: {
              ownerScope: auth.owner,
              holdReference: command.holdReference,
            },
          },
        }),
      ).toMatchObject({ removedAt: null });
      expect(
        (
          await db.payment.findUniqueOrThrow({
            where: { id: command.paymentId },
          })
        ).version,
      ).toBe(1);
      expect(
        await db.paymentHoldOperation.count({
          where: { ownerScope: auth.owner, operationId: remove.operationId },
        }),
      ).toBe(0);
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "PaymentHoldOperation" DROP CONSTRAINT test_removal_failure',
      );
    }
    expect(await service.submit(remove)).toMatchObject({
      outcome: 'REMOVED',
      paymentVersion: 2,
    });
  });

  it('rejects supplied ownership and rotating credential fields as business bindings', async () => {
    const { command } = await fixture();
    for (const extra of [
      { ownerScope: auth.owner },
      { serviceId: auth.owner },
      { jti: randomUUID() },
      { sessionId: randomUUID() },
      { accessToken: 'synthetic-untrusted-proof' },
    ]) {
      await expect(service.submit({ ...command, ...extra })).rejects.toThrow(
        'INVALID_HOLD_INPUT',
      );
    }
    expect(
      await db.paymentHold.count({ where: { paymentId: command.paymentId } }),
    ).toBe(0);
    expect(auth.checks).toHaveLength(0);
  });

  it('same operation ID across callers recovers only that callers resource and result', async () => {
    const { command } = await fixture();
    const firstService = service;
    const first = await firstService.submit(command);
    const otherPayment = await db.payment.create({
      data: { assignmentId: randomUUID(), grossMinor: 1000n },
    });
    const other = new SyntheticAuthority();
    other.owner = 'urn:test:service:separate-owner';
    const otherService = new PaymentHoldService(db, other);
    const secondCommand = {
      ...command,
      paymentId: otherPayment.id,
      assignmentId: otherPayment.assignmentId,
    };
    const second = await otherService.submit(secondCommand);
    expect(first).not.toEqual(second);
    expect(await firstService.lookup(command.operationId)).toEqual(first);
    expect(await otherService.lookup(command.operationId)).toEqual(second);
  });

  it('committed removal survives disclosure denial and exact retry does not require new-mutation authority', async () => {
    const { command } = await fixture();
    await service.submit(command);
    const remove = removal(command);
    auth.denyDisclosure = true;
    await expect(service.submit(remove)).rejects.toThrow('DISCLOSURE_DENIED');
    expect(
      await db.paymentHold.count({
        where: { paymentId: command.paymentId, removedAt: null },
      }),
    ).toBe(0);
    auth.denyDisclosure = false;
    auth.onCheck = (stage) =>
      stage === 'mutation'
        ? Promise.reject(new Error('NEW_MUTATION_DENIED'))
        : Promise.resolve();
    const recovered = await new PaymentHoldService(db, auth).submit(remove);
    expect(recovered).toMatchObject({ outcome: 'REMOVED', paymentVersion: 2 });
    expect(await service.lookup(remove.operationId)).toEqual(recovered);
    await expect(service.submit(removal(command))).rejects.toThrow(
      'NEW_MUTATION_DENIED',
    );
  });

  it.each(['operation-lock', 'payment-lock'] as const)(
    'rechecks current authority after a real %s wait',
    async (denied) => {
      const { command } = await fixture();
      const held = gate(),
        unblock = gate();
      const blocker = db.$transaction(
        async (tx) => {
          if (denied === 'operation-lock') {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['payment-hold-operation', auth.owner, command.operationId])}, 0))::text`;
          } else {
            await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${command.paymentId}::uuid FOR UPDATE`;
          }
          held.open();
          await unblock.promise;
        },
        { timeout: 15000 },
      );
      await held.promise;
      auth.onCheck = (stage) =>
        stage === denied
          ? Promise.reject(new Error('REVOKED_AFTER_WAIT'))
          : Promise.resolve();
      const rejected = expect(service.submit(command)).rejects.toThrow(
        'REVOKED_AFTER_WAIT',
      );
      try {
        let waiting = false;
        for (let i = 0; i < 100; i++) {
          const rows = await db.$queryRaw<
            { n: bigint }[]
          >`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (rows[0].n > 0n) {
            waiting = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(waiting).toBe(true);
        // Absence while the admitted submission waits does not establish no execution.
        expect(await service.lookup(command.operationId)).toBeNull();
      } finally {
        unblock.open();
        await blocker;
      }
      await rejected;
      expect(
        await db.paymentHoldOperation.count({
          where: { operationId: command.operationId },
        }),
      ).toBe(0);
    },
  );
});
