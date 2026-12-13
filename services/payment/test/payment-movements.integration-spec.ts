import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../src/database.service';
import type { MoneyMovement, Payment } from '../src/generated/prisma/client';
import { PaymentApprovalRepository } from '../src/payments/payment-approval.repository';
import { PaymentApprovalService } from '../src/payments/payment-approval.service';
import { PaymentRepository } from '../src/payments/payment.repository';
import { PaymentReleaseService } from '../src/payments/payment-release.service';
import {
  PaymentMutationAuthority,
  type CompletionEvidence,
} from '../src/payments/completion-evidence';
import {
  MoneyMovementService,
  MoneyMovementAuthority,
  MoneyMovementRecovery,
  type MovementObservation,
  type MovementStage,
  type MovementPrincipal,
} from '../src/payments/money-movements';
import { evidenceFor } from './completion.fixture';

jest.setTimeout(30000);
class SyntheticMovementAuthority extends MoneyMovementAuthority {
  actor = randomUUID();
  service = 'urn:test:payment-client';
  denied = false;
  discloseDenied = false;
  onCheck: (stage: MovementStage) => Promise<void> = () => Promise.resolve();
  override admit() {
    return Promise.resolve({ serviceId: this.service, accountId: this.actor });
  }
  override async check(p: MovementPrincipal, stage: MovementStage) {
    await this.onCheck(stage);
    if (
      this.denied ||
      p.accountId !== this.actor ||
      p.serviceId !== this.service ||
      (stage === 'disclosure' && this.discloseDenied)
    )
      throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
  }
}
class SyntheticRecovery extends MoneyMovementRecovery {
  state: MovementObservation['state'] = 'PROCESSING';
  finalNoTransfer: true | undefined;
  unavailable = false;
  reference = randomUUID();
  calls = 0;
  override observe(m: MoneyMovement): Promise<MovementObservation> {
    this.calls++;
    return this.unavailable
      ? Promise.reject(new Error('Provider unavailable'))
      : Promise.resolve({
          movementId: m.id,
          operationId: m.operationId,
          amountMinor: m.amountMinor.toString(),
          currency: 'LKR',
          providerReference: this.reference,
          state: this.state,
          finalNoTransfer: this.finalNoTransfer,
        });
  }
}
class SyntheticCompletionAuthority extends PaymentMutationAuthority {
  denied = false;
  evidence!: CompletionEvidence;
  checks = 0;
  onCheck: () => Promise<void> = () => Promise.resolve();
  override async check(_p: Payment): Promise<CompletionEvidence> {
    void _p;
    this.checks++;
    await this.onCheck();
    return this.denied
      ? Promise.reject(new Error('AUTHORITY_REVOKED'))
      : Promise.resolve(this.evidence);
  }
}
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { promise, open };
}

describe('Completion binding, refunds and withdrawals with PostgreSQL', () => {
  const db = new DatabaseService();
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      url.pathname !== '/gigzlk_payment_test' ||
      !['127.0.0.1', 'localhost'].includes(url.hostname)
    )
      throw new Error('Requires disposable loopback payment test DB');
    await db.$connect();
  });
  afterAll(async () => {
    await db.$disconnect();
  });
  async function payment(approved = false) {
    const p = await db.payment.create({
      data: {
        assignmentId: randomUUID(),
        grossMinor: 10000n,
        fundedAt: new Date(),
        approvedAt: approved ? new Date() : null,
      },
    });
    const evidence = evidenceFor(p.assignmentId);
    if (approved)
      await db.paymentCompletionBinding.create({
        data: {
          paymentId: p.id,
          evidence: { ...evidence },
          workerAccountId: evidence.workerAccountId,
        },
      });
    return { p, evidence };
  }
  function movements() {
    const auth = new SyntheticMovementAuthority(),
      recovery = new SyntheticRecovery();
    return {
      auth,
      recovery,
      service: new MoneyMovementService(db, auth, recovery),
    };
  }
  async function earnings(worker: string) {
    const { p, evidence } = await payment();
    evidence.workerAccountId = worker;
    const authority = new SyntheticCompletionAuthority();
    authority.evidence = evidence;
    await new PaymentApprovalRepository(db, authority).approve(
      p.id,
      evidence.approvedBy,
      randomUUID(),
      p.version,
    );
    await new PaymentReleaseService(db, authority).release(
      p.id,
      'synthetic-service',
      randomUUID(),
    );
    return p;
  }
  async function waitForPaymentLock(id: string) {
    for (let i = 0; i < 100; i++) {
      const rows = await db.$queryRaw<
        { n: bigint }[]
      >`SELECT count(*)::bigint AS n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%Payment%' AND query LIKE '%FOR UPDATE%' AND pid<>pg_backend_pid()`;
      if (rows[0].n > 0n) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Mutation did not wait on payment lock ${id}`);
  }
  async function lockPayment(id: string) {
    const locked = gate(),
      unlock = gate();
    const done = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id"=${id}::uuid FOR UPDATE`;
        locked.open();
        await unlock.promise;
      },
      { timeout: 15000 },
    );
    await locked.promise;
    return { unlock: unlock.open, done };
  }

  async function bounded<T>(
    promise: Promise<T>,
    label: string,
    ms = 8000,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(label)), ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  function pauseResource() {
    const reached = gate(),
      resume = gate();
    let once = true;
    return {
      reached: reached.promise,
      resume: resume.open,
      hook: async () => {
        if (once) {
          once = false;
          reached.open();
          await bounded(resume.promise, 'Commit barrier not released');
        }
      },
    };
  }
  async function orderedRace(
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
    pause: ReturnType<typeof pauseResource>,
    kind: 'PAYMENT' | 'WORKER',
    onWait: () => void = () => {},
  ) {
    const settle = (p: Promise<unknown>) =>
      p.then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason) => ({
          status: 'rejected' as const,
          reason: reason as unknown,
        }),
      );
    const a = settle(first());
    let b: ReturnType<typeof settle> | undefined;
    let secondDone = false;
    try {
      await bounded(
        Promise.race([
          pause.reached,
          a.then(() => {
            throw new Error(
              'First transaction finished before its lock barrier',
            );
          }),
        ]),
        'First lock barrier not reached',
      );
      b = settle(second()).then((result) => {
        secondDone = true;
        return result;
      });
      let observed = false;
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        const rows =
          kind === 'PAYMENT'
            ? await db.$queryRaw<
                { n: bigint }[]
              >`SELECT count(*)::bigint AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%"Payment"%' AND query LIKE '%FOR UPDATE%' AND pid<>pg_backend_pid()`
            : await db.$queryRaw<
                { n: bigint }[]
              >`SELECT count(*)::bigint AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock%' AND pid<>pg_backend_pid()`;
        if (rows[0].n > 0n) {
          observed = true;
          break;
        }
        if (secondDone) break;
        await new Promise((resolve) => setTimeout(resolve, 10)); // polling only; observed PG wait is the proof
      }
      expect(observed).toBe(true);
      expect(secondDone).toBe(false);
      onWait();
      pause.resume();
      return await bounded(
        Promise.all([a, b]),
        'Ordered transactions did not settle',
        20000,
      );
    } finally {
      pause.resume();
      await bounded(
        Promise.all([a, ...(b ? [b] : [])]),
        'Ordered race cleanup failed',
        20000,
      );
    }
  }
  function pauseMovement(
    auth: SyntheticMovementAuthority,
    pause: ReturnType<typeof pauseResource>,
  ) {
    auth.onCheck = (stage) =>
      stage === 'resource-lock' ? pause.hook() : Promise.resolve();
  }
  async function balanced(operationId: string) {
    const movement = await db.moneyMovement.findFirstOrThrow({
      where: { operationId },
    });
    const rows = await db.movementJournal.findMany({
      where: { movementId: movement.id },
    });
    expect(rows.filter((row) => row.phase === 'RESERVE')).toHaveLength(1);
    for (const row of rows) {
      expect(row.debitMinor).toBe(row.creditMinor);
      expect(row.debitMinor).toBe(movement.amountMinor);
    }
    return movement;
  }
  it.each(['A', 'B'] as const)(
    'competing refunds observe committed reservations when %s commits first',
    async (order) => {
      const { p } = await payment();
      await db.payment.update({
        where: { id: p.id },
        data: { holdActive: true },
      });
      const hold = await db.paymentHold.create({
        data: {
          ownerScope: 'urn:test:independent-hold',
          holdReference: randomUUID(),
          paymentId: p.id,
          binding: {
            paymentId: p.id,
            assignmentId: p.assignmentId,
            contractId: randomUUID(),
            assignmentRevision: 1,
            acceptedContractRevision: 1,
            disputeId: randomUUID(),
            placementDecisionId: null,
          },
        },
      });
      const { service, auth } = movements(),
        pause = pauseResource();
      pauseMovement(auth, pause);
      const a = {
          kind: 'REFUND' as const,
          operationId: randomUUID(),
          paymentId: p.id,
          amountMinor: '6000',
        },
        b = { ...a, operationId: randomUUID(), amountMinor: '7000' };
      const first = order === 'A' ? a : b,
        second = order === 'A' ? b : a;
      const outcomes = await orderedRace(
        () => service.request(first, 'test'),
        () => service.request(second, 'test'),
        pause,
        'PAYMENT',
      );
      expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'rejected']);
      expect(
        (
          await db.moneyMovement.aggregate({
            where: { paymentId: p.id, state: { not: 'FAILED' } },
            _sum: { amountMinor: true },
          })
        )._sum.amountMinor,
      ).toBe(BigInt(first.amountMinor));
      expect(
        await db.moneyMovement.count({
          where: { operationId: second.operationId },
        }),
      ).toBe(0);
      await balanced(first.operationId);
      expect(
        (await db.payment.findUniqueOrThrow({ where: { id: p.id } }))
          .holdActive,
      ).toBe(true);
      expect(
        (
          await db.paymentHold.findUniqueOrThrow({
            where: {
              ownerScope_holdReference: {
                ownerScope: hold.ownerScope,
                holdReference: hold.holdReference,
              },
            },
          })
        ).removedAt,
      ).toBeNull();
    },
  );
  it.each(['REFUND', 'RELEASE'] as const)(
    'refund/release sees the committed winner when %s commits first',
    async (order) => {
      const { p, evidence } = await payment(true),
        completion = new SyntheticCompletionAuthority();
      completion.evidence = evidence;
      const { service, auth } = movements(),
        pause = pauseResource(),
        operationId = randomUUID();
      const refund = () =>
        service.request(
          {
            kind: 'REFUND',
            operationId,
            paymentId: p.id,
            amountMinor: '10000',
          },
          'test',
        );
      const release = () =>
        new PaymentReleaseService(db, completion).release(
          p.id,
          'synthetic-ordered-release',
          randomUUID(),
        );
      if (order === 'REFUND') pauseMovement(auth, pause);
      else completion.onCheck = pause.hook;
      const outcomes = await orderedRace(
        order === 'REFUND' ? refund : release,
        order === 'REFUND' ? release : refund,
        pause,
        'PAYMENT',
      );
      expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'rejected']);
      expect(
        await db.releaseJournal.count({ where: { paymentId: p.id } }),
      ).toBe(order === 'RELEASE' ? 1 : 0);
      expect(await db.moneyMovement.count({ where: { paymentId: p.id } })).toBe(
        order === 'REFUND' ? 1 : 0,
      );
      if (order === 'REFUND') await balanced(operationId);
      else {
        const entries = await db.ledgerEntry.findMany({
          where: { journal: { paymentId: p.id } },
        });
        const sum = (side: string) =>
          entries
            .filter((e) => e.side === side)
            .reduce((total, e) => total + e.amountMinor, 0n);
        expect(sum('DEBIT')).toBe(sum('CREDIT'));
      }
    },
  );
  it.each(['A', 'B'] as const)(
    'withdrawals observe committed worker reservations when %s commits first',
    async (order) => {
      const { service, auth } = movements();
      await earnings(auth.actor);
      const pause = pauseResource();
      pauseMovement(auth, pause);
      const a = {
          kind: 'WITHDRAWAL' as const,
          operationId: randomUUID(),
          amountMinor: '6000',
        },
        b = { ...a, operationId: randomUUID(), amountMinor: '7000' };
      const first = order === 'A' ? a : b,
        second = order === 'A' ? b : a;
      const outcomes = await orderedRace(
        () => service.request(first, 'test'),
        () => service.request(second, 'test'),
        pause,
        'WORKER',
      );
      expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'rejected']);
      await balanced(first.operationId);
      expect((await service.history('test')).availableMinor).toBe(
        (9000n - BigInt(first.amountMinor)).toString(),
      );
      expect(
        await db.moneyMovement.count({
          where: { operationId: second.operationId },
        }),
      ).toBe(0);
    },
  );
  it.each(['REFUND', 'WITHDRAWAL'] as const)(
    'definite %s failure restoration serializes in both commit orders',
    async (kind) => {
      for (const restorationFirst of [true, false]) {
        const { service, auth, recovery } = movements();
        const fixture =
          kind === 'REFUND' ? (await payment()).p : await earnings(auth.actor);
        const old =
          kind === 'REFUND'
            ? {
                kind,
                operationId: randomUUID(),
                paymentId: fixture.id,
                amountMinor: '3000',
              }
            : { kind, operationId: randomUUID(), amountMinor: '3000' };
        await service.request(old, 'test');
        recovery.state = 'FAILED';
        recovery.finalNoTransfer = true;
        const next = { ...old, operationId: randomUUID(), amountMinor: '5000' },
          pause = pauseResource();
        pauseMovement(auth, pause);
        const restore = () => service.reconcile(old.operationId, 'test'),
          request = () => service.request(next, 'test');
        const results = await orderedRace(
          restorationFirst ? restore : request,
          restorationFirst ? request : restore,
          pause,
          kind === 'REFUND' ? 'PAYMENT' : 'WORKER',
        );
        for (const result of results)
          if (result.status === 'rejected') throw result.reason;
        expect(results.map((r) => r.status)).toEqual([
          'fulfilled',
          'fulfilled',
        ]);
        const failed = await balanced(old.operationId);
        expect(failed.state).toBe('FAILED');
        await balanced(next.operationId);
        expect(
          await db.movementJournal.count({
            where: { movementId: failed.id, phase: 'RESTORE' },
          }),
        ).toBe(1);
        if (kind === 'WITHDRAWAL')
          expect((await service.history('test')).availableMinor).toBe('4000');
        else
          expect(
            (
              await db.moneyMovement.aggregate({
                where: { paymentId: fixture.id, state: { not: 'FAILED' } },
                _sum: { amountMinor: true },
              })
            )._sum.amountMinor,
          ).toBe(5000n);
      }
    },
  );
  it('revocation during an observed worker-lock wait cannot reserve a withdrawal', async () => {
    const first = movements(),
      second = movements();
    second.auth.actor = first.auth.actor;
    await earnings(first.auth.actor);
    const pause = pauseResource();
    pauseMovement(first.auth, pause);
    const firstOp = randomUUID(),
      secondOp = randomUUID();
    const outcomes = await orderedRace(
      () =>
        first.service.request(
          { kind: 'WITHDRAWAL', operationId: firstOp, amountMinor: '6000' },
          'test',
        ),
      () =>
        second.service.request(
          { kind: 'WITHDRAWAL', operationId: secondOp, amountMinor: '3000' },
          'test',
        ),
      pause,
      'WORKER',
      () => {
        second.auth.denied = true;
      },
    );
    expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'rejected']);
    expect(
      await db.moneyMovement.count({ where: { operationId: secondOp } }),
    ).toBe(0);
    await balanced(firstOp);
    expect((await first.service.history('test')).availableMinor).toBe('3000');
  });

  it.each([
    'session',
    'identity',
    'permission',
    'contract',
    'completion',
  ] as const)(
    'rejects approval when %s changes during row-lock wait',
    async (kind) => {
      const { p, evidence } = await payment();
      let revoked = false;
      const service = new PaymentApprovalService(
        {
          checkSession: () =>
            revoked && kind === 'session'
              ? Promise.reject(new Error('SESSION_REVOKED'))
              : Promise.resolve({
                  accountId:
                    revoked && kind === 'identity'
                      ? randomUUID()
                      : evidence.approvedBy,
                }),
        },
        {
          canReadPayment: () => Promise.resolve(false),
          canApprovePayment: () =>
            Promise.resolve(!(revoked && kind === 'permission')),
          authorizeCompletion: () =>
            Promise.resolve(!(revoked && kind === 'contract')),
        },
        {
          lookupEvidence: () =>
            Promise.resolve(
              revoked && kind === 'completion'
                ? { ...evidence, submissionRevision: 2 }
                : evidence,
            ),
        },
        new PaymentRepository(db),
        new PaymentApprovalRepository(db),
      );
      const lock = await lockPayment(p.id);
      const pending = service.approve(p.id, 'synthetic', randomUUID());
      const outcome = pending.then(
        () => false,
        () => true,
      );
      try {
        await waitForPaymentLock(p.id);
        revoked = true;
      } finally {
        lock.unlock();
        await lock.done;
      }
      expect(await outcome).toBe(true);
      expect(
        (await db.payment.findUniqueOrThrow({ where: { id: p.id } }))
          .approvedAt,
      ).toBeNull();
      expect(
        await db.paymentCompletionBinding.count({ where: { paymentId: p.id } }),
      ).toBe(0);
      expect(
        await db.paymentApprovalRequest.count({ where: { paymentId: p.id } }),
      ).toBe(0);
    },
  );
  it.each(['authority', 'evidence'] as const)(
    'rejects release when %s changes during row-lock wait',
    async (kind) => {
      const { p, evidence } = await payment(true),
        authority = new SyntheticCompletionAuthority();
      authority.evidence = evidence;
      const lock = await lockPayment(p.id);
      const pending = new PaymentReleaseService(db, authority).release(
        p.id,
        'synthetic',
        randomUUID(),
      );
      const outcome = pending.then(
        () => false,
        () => true,
      );
      try {
        await waitForPaymentLock(p.id);
        expect(authority.checks).toBe(0);
        if (kind === 'authority') authority.denied = true;
        else authority.evidence = { ...evidence, submissionRevision: 2 };
      } finally {
        lock.unlock();
        await lock.done;
      }
      expect(await outcome).toBe(true);
      expect(
        await db.releaseJournal.count({ where: { paymentId: p.id } }),
      ).toBe(0);
      expect(await db.outboxEvent.count({ where: { aggregateId: p.id } })).toBe(
        0,
      );
      expect(
        (await db.payment.findUniqueOrThrow({ where: { id: p.id } }))
          .releasedAt,
      ).toBeNull();
    },
  );
  it.each([
    'contractRevision',
    'submissionId',
    'submissionRevision',
    'approvalId',
    'approvedBy',
    'workerAccountId',
  ] as const)('rejects changed exact %s on release', async (field) => {
    const { p, evidence } = await payment(true),
      a = new SyntheticCompletionAuthority();
    a.evidence = {
      ...evidence,
      [field]: typeof evidence[field] === 'number' ? 2 : randomUUID(),
    };
    await expect(
      new PaymentReleaseService(db, a).release(p.id, 'synthetic', randomUUID()),
    ).rejects.toThrow();
    expect(await db.releaseJournal.count({ where: { paymentId: p.id } })).toBe(
      0,
    );
  });
  it('does not fabricate binding for a legacy approval', async () => {
    const p = await db.payment.create({
        data: {
          assignmentId: randomUUID(),
          grossMinor: 100n,
          fundedAt: new Date(),
          approvedAt: new Date(),
        },
      }),
      a = new SyntheticCompletionAuthority();
    a.evidence = evidenceFor(p.assignmentId);
    await expect(
      new PaymentReleaseService(db, a).release(p.id, 'synthetic', randomUUID()),
    ).rejects.toThrow();
  });
  it('serializes competing releases to one journal and one event', async () => {
    const { p, evidence } = await payment(true),
      a = new SyntheticCompletionAuthority();
    a.evidence = evidence;
    const s = new PaymentReleaseService(db, a),
      key = randomUUID();
    const [first, second] = await Promise.all([
      s.release(p.id, 'synthetic', key),
      s.release(p.id, 'synthetic', key),
    ]);
    expect(first.id).toBe(second.id);
    expect(await db.releaseJournal.count({ where: { paymentId: p.id } })).toBe(
      1,
    );
    expect(await db.outboxEvent.count({ where: { aggregateId: p.id } })).toBe(
      1,
    );
  });
  it('reserves partial and full refunds idempotently without over-refunding', async () => {
    const { p } = await payment(),
      { service } = movements(),
      operationId = randomUUID();
    const command = {
      kind: 'REFUND' as const,
      operationId,
      paymentId: p.id,
      amountMinor: '4000',
    };
    const [a, b] = await Promise.all([
      service.request(command, 'test'),
      service.request(command, 'test'),
    ]);
    expect(a).toEqual(b);
    await expect(
      service.request({ ...command, amountMinor: '4001' }, 'test'),
    ).rejects.toThrow();
    const outcomes = await Promise.allSettled([
      service.request(
        { ...command, operationId: randomUUID(), amountMinor: '6000' },
        'test',
      ),
      service.request(
        { ...command, operationId: randomUUID(), amountMinor: '6000' },
        'test',
      ),
    ]);
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const sum = await db.moneyMovement.aggregate({
      where: { paymentId: p.id },
      _sum: { amountMinor: true },
    });
    expect(sum._sum.amountMinor).toBe(10000n);
  });
  it('refund keeps legacy/owned hold restrictions and fences release', async () => {
    const { p, evidence } = await payment(true),
      a = new SyntheticCompletionAuthority();
    a.evidence = evidence;
    await db.payment.update({
      where: { id: p.id },
      data: { holdActive: true },
    });
    const { service } = movements();
    await service.request(
      {
        kind: 'REFUND',
        operationId: randomUUID(),
        paymentId: p.id,
        amountMinor: '1000',
      },
      'test',
    );
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: p.id } })).holdActive,
    ).toBe(true);
    await expect(
      new PaymentReleaseService(db, a).release(p.id, 'synthetic', randomUUID()),
    ).rejects.toThrow();
  });
  it('release/refund race permits only one fund reservation', async () => {
    const { p, evidence } = await payment(true),
      a = new SyntheticCompletionAuthority();
    a.evidence = evidence;
    const { service } = movements();
    const outcomes = await Promise.allSettled([
      new PaymentReleaseService(db, a).release(p.id, 'synthetic', randomUUID()),
      service.request(
        {
          kind: 'REFUND',
          operationId: randomUUID(),
          paymentId: p.id,
          amountMinor: '1000',
        },
        'test',
      ),
    ]);
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('settles refund with balanced immutable reversal journals and restores only a definite failure', async () => {
    const { p } = await payment(),
      { service, recovery } = movements();
    const op = randomUUID();
    await service.request(
      { kind: 'REFUND', operationId: op, paymentId: p.id, amountMinor: '5000' },
      'test',
    );
    recovery.unavailable = true;
    await expect(service.reconcile(op, 'test')).rejects.toThrow();
    expect((await service.lookup(op, 'test'))?.state).toBe('REQUESTED');
    recovery.unavailable = false;
    recovery.state = 'FAILED';
    await expect(service.reconcile(op, 'test')).rejects.toThrow();
    recovery.finalNoTransfer = true;
    expect((await service.reconcile(op, 'test')).state).toBe('FAILED');
    const m = await db.moneyMovement.findFirstOrThrow({
      where: { operationId: op },
    });
    const journals = await db.movementJournal.findMany({
      where: { movementId: m.id },
    });
    expect(journals).toHaveLength(2);
    for (const j of journals) expect(j.debitMinor).toBe(j.creditMinor);
    await expect(
      db.movementJournal.updateMany({
        where: { movementId: m.id },
        data: { debitMinor: 1n },
      }),
    ).rejects.toThrow();
    await service.request(
      {
        kind: 'REFUND',
        operationId: randomUUID(),
        paymentId: p.id,
        amountMinor: '10000',
      },
      'test',
    );
  });
  it('reserves withdrawals under a worker lock, excludes other workers and prevents concurrent overdraft', async () => {
    const { service, auth } = movements();
    await earnings(auth.actor);
    expect((await service.history('test')).availableMinor).toBe('9000');
    const results = await Promise.allSettled([
      service.request(
        { kind: 'WITHDRAWAL', operationId: randomUUID(), amountMinor: '6000' },
        'test',
      ),
      service.request(
        { kind: 'WITHDRAWAL', operationId: randomUUID(), amountMinor: '6000' },
        'test',
      ),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await service.history('test')).availableMinor).toBe('3000');
    auth.actor = randomUUID();
    expect((await service.history('test')).items).toHaveLength(0);
    expect((await service.history('test')).availableMinor).toBe('0');
  });
  it('withdrawal retry is durable, caller-scoped, and does not reserve again', async () => {
    const { service, auth } = movements();
    await earnings(auth.actor);
    const operationId = randomUUID();
    const c = { kind: 'WITHDRAWAL' as const, operationId, amountMinor: '5000' };
    const [a, b] = await Promise.all([
      service.request(c, 'test'),
      service.request(c, 'test'),
    ]);
    expect(a).toEqual(b);
    expect(
      await new MoneyMovementService(db, auth, new SyntheticRecovery()).lookup(
        operationId,
        'test',
      ),
    ).toEqual(a);
    await expect(
      service.request({ ...c, amountMinor: '5001' }, 'test'),
    ).rejects.toThrow();
    auth.service = 'urn:test:other';
    expect(await service.lookup(operationId, 'test')).toBeNull();
  });
  it('paid withdrawal cannot restore balance; failed withdrawal restores exactly once', async () => {
    const { service, auth, recovery } = movements();
    await earnings(auth.actor);
    const op = randomUUID();
    await service.request(
      { kind: 'WITHDRAWAL', operationId: op, amountMinor: '3000' },
      'test',
    );
    expect((await service.reconcile(op, 'test')).state).toBe('PROCESSING');
    recovery.state = 'PAID';
    expect((await service.reconcile(op, 'test')).state).toBe('PAID');
    expect((await service.reconcile(op, 'test')).state).toBe('PAID');
    expect((await service.history('test')).availableMinor).toBe('6000');
    recovery.state = 'FAILED';
    recovery.finalNoTransfer = true;
    await expect(service.reconcile(op, 'test')).rejects.toThrow();
    const failed = randomUUID();
    await service.request(
      { kind: 'WITHDRAWAL', operationId: failed, amountMinor: '6000' },
      'test',
    );
    recovery.reference = randomUUID();
    expect((await service.reconcile(failed, 'test')).state).toBe('FAILED');
    expect((await service.reconcile(failed, 'test')).state).toBe('FAILED');
    expect((await service.history('test')).availableMinor).toBe('6000');
  });
  it('disclosure denial preserves original operation and reservation for later recovery', async () => {
    const { service, auth } = movements();
    await earnings(auth.actor);
    const op = randomUUID();
    auth.discloseDenied = true;
    await expect(
      service.request(
        { kind: 'WITHDRAWAL', operationId: op, amountMinor: '1000' },
        'test',
      ),
    ).rejects.toThrow();
    auth.discloseDenied = false;
    expect((await service.lookup(op, 'test'))?.state).toBe('REQUESTED');
    expect((await service.history('test')).availableMinor).toBe('8000');
    await service.request(
      { kind: 'WITHDRAWAL', operationId: op, amountMinor: '1000' },
      'test',
    );
    expect((await service.history('test')).availableMinor).toBe('8000');
  });
  it('rejects stale expected versions without persisting evidence or approval', async () => {
    const { p, evidence } = await payment(),
      a = new SyntheticCompletionAuthority();
    a.evidence = evidence;
    await expect(
      new PaymentApprovalRepository(db, a).approve(
        p.id,
        evidence.approvedBy,
        randomUUID(),
        p.version + 1,
      ),
    ).rejects.toThrow();
    expect(
      await db.paymentCompletionBinding.count({ where: { paymentId: p.id } }),
    ).toBe(0);
  });
  it('pins the admitted actor when verification changes identity before mutation', async () => {
    const { service, auth } = movements(),
      { p } = await payment(),
      operationId = randomUUID();
    auth.onCheck = (stage) => {
      if (stage === 'operation-lock') auth.actor = randomUUID();
      return Promise.resolve();
    };
    await expect(
      service.request(
        { kind: 'REFUND', operationId, paymentId: p.id, amountMinor: '10' },
        'test',
      ),
    ).rejects.toThrow();
    expect(await db.moneyMovement.count({ where: { operationId } })).toBe(0);
  });
  it('rolls back balance reservation and journal when outbox persistence fails', async () => {
    const { auth, recovery } = movements();
    await earnings(auth.actor);
    const operationId = randomUUID();
    const broken = db.$extends({
      query: {
        outboxEvent: {
          create() {
            throw new Error('Synthetic outbox failure');
          },
        },
      },
    });
    await expect(
      new MoneyMovementService(
        broken as unknown as DatabaseService,
        auth,
        recovery,
      ).request(
        { kind: 'WITHDRAWAL', operationId, amountMinor: '9000' },
        'test',
      ),
    ).rejects.toThrow('Synthetic outbox failure');
    expect(await db.moneyMovement.count({ where: { operationId } })).toBe(0);
    expect(
      (await new MoneyMovementService(db, auth, recovery).history('test'))
        .availableMinor,
    ).toBe('9000');
  });
  it('settles a full refund once and never reopens its reservation', async () => {
    const { service, recovery } = movements(),
      { p } = await payment(),
      operationId = randomUUID();
    await service.request(
      { kind: 'REFUND', operationId, paymentId: p.id, amountMinor: '10000' },
      'test',
    );
    recovery.state = 'PAID';
    expect((await service.reconcile(operationId, 'test')).state).toBe('PAID');
    expect((await service.reconcile(operationId, 'test')).state).toBe('PAID');
    await expect(
      service.request(
        {
          kind: 'REFUND',
          operationId: randomUUID(),
          paymentId: p.id,
          amountMinor: '1',
        },
        'test',
      ),
    ).rejects.toThrow();
    const m = await db.moneyMovement.findFirstOrThrow({
      where: { operationId },
    });
    expect(
      await db.movementJournal.count({ where: { movementId: m.id } }),
    ).toBe(2);
    await expect(
      db.moneyMovement.delete({ where: { id: m.id } }),
    ).rejects.toThrow();
  });
  it('excludes released funds under a retained legacy hold from worker availability', async () => {
    const { service, auth } = movements(),
      p = await earnings(auth.actor);
    await db.payment.update({
      where: { id: p.id },
      data: { holdActive: true },
    });
    expect((await service.history('test')).availableMinor).toBe('0');
    await expect(
      service.request(
        { kind: 'WITHDRAWAL', operationId: randomUUID(), amountMinor: '1' },
        'test',
      ),
    ).rejects.toThrow();
  });
  it('missing recovery preserves operation identity and cannot restore or create funds', async () => {
    const { service, recovery } = movements();
    const operationId = randomUUID();
    expect(await service.lookup(operationId, 'test')).toBeNull();
    await expect(service.reconcile(operationId, 'test')).rejects.toThrow();
    expect(recovery.calls).toBe(0);
    expect(await db.moneyMovement.count({ where: { operationId } })).toBe(0);
  });
  it('runtime authorities and provider recovery deny without database/provider mutation', async () => {
    await expect(
      new MoneyMovementService(
        db,
        new MoneyMovementAuthority(),
        new MoneyMovementRecovery(),
      ).request(
        { kind: 'WITHDRAWAL', operationId: randomUUID(), amountMinor: '1' },
        'test',
      ),
    ).rejects.toThrow();
    const { p } = await payment();
    await expect(
      new PaymentApprovalRepository(db).approve(
        p.id,
        randomUUID(),
        randomUUID(),
        p.version,
      ),
    ).rejects.toThrow();
    await expect(
      new PaymentReleaseService(db).release(p.id, 'runtime', randomUUID()),
    ).rejects.toThrow();
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: p.id } })).approvedAt,
    ).toBeNull();
  });
});
