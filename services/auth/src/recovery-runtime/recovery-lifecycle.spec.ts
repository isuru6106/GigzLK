import {
  bindRecoveryLifecycle,
  DenyRecoveryLifecycle,
} from './recovery-lifecycle';
import type {
  RecoveryLifecyclePort,
  RecoverySettlement,
} from './recovery-lifecycle';

describe('proposed isolated Auth transaction lifecycle', () => {
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  function input() {
    return {
      binding: {
        callerIssuer: 'urn:test:bff',
        audience: 'MARKETPLACE' as const,
        contextBinding: 'ctx',
        namespaceId: uuid(1),
        epoch: uuid(2),
        attemptComponent: uuid(3),
      },
      grant: {
        workerIssuer: 'urn:test:worker',
        workerSubject: 'worker',
        serviceAudience: 'urn:test:auth',
        grantIssuer: 'urn:test:grants',
        grantId: uuid(4),
        grantVersion: 1,
        action: 'CANCEL_LOGIN' as const,
        issuedAtMs: 100,
        expiresAtMs: 1000,
      },
      invocationId: uuid(5),
      ownerFence: 1,
    };
  }
  function owner() {
    return {
      enterTransaction: jest
        .fn()
        .mockReturnValue(Object.freeze({ ticket: 'synthetic' })),
      validate: jest.fn(),
      settleTransaction: jest.fn(),
      uncertain: jest.fn(),
      reconcileTransaction: jest
        .fn<Promise<RecoverySettlement>, unknown[]>()
        .mockResolvedValue({
          kind: 'COMMIT_CONFIRMED',
          evidenceId: 'operator:1',
        }),
    } satisfies RecoveryLifecyclePort;
  }
  it('serializes reconciliation and rejects competing late settlement callbacks', async () => {
    const p = owner(),
      h = bindRecoveryLifecycle(input(), p);
    let resolve!: (value: RecoverySettlement) => void;
    p.reconcileTransaction.mockReturnValueOnce(
      new Promise<RecoverySettlement>((done) => {
        resolve = done;
      }),
    );
    h.enterTransaction();
    h.beforeCommit();
    h.uncertain();
    const pending = h.reconcileTransaction({ operator: 'synthetic-fresh' });
    await expect(
      h.reconcileTransaction({ operator: 'competing' }),
    ).rejects.toThrow();
    expect(() =>
      h.settleTransaction({ kind: 'COMMIT_CONFIRMED', evidenceId: 'late' }),
    ).toThrow();
    resolve({ kind: 'COMMIT_CONFIRMED', evidenceId: 'operator:1' });
    await expect(pending).resolves.toEqual({
      kind: 'COMMIT_CONFIRMED',
      evidenceId: 'operator:1',
    });
    expect(p.reconcileTransaction).toHaveBeenCalledTimes(1);
  });
  it('defaults denying, with no normal runtime/provider activation', () => {
    expect(() => bindRecoveryLifecycle(input()).enterTransaction()).toThrow();
    expect(() => new DenyRecoveryLifecycle().settleTransaction()).toThrow();
  });
  it('snapshots immutable original context; retry grants change no business identity', () => {
    const source = input(),
      p = owner(),
      a = bindRecoveryLifecycle(source, p);
    const second = input();
    second.grant.grantId = uuid(9);
    second.invocationId = uuid(8);
    const b = bindRecoveryLifecycle(second, p);
    source.binding.contextBinding = 'changed';
    source.grant.workerSubject = 'changed';
    expect(a.context.operationId).toBe(b.context.operationId);
    expect(a.context.binding.contextBinding).toBe('ctx');
    expect(a.context.grant.workerSubject).toBe('worker');
    expect(
      Object.isFrozen(a.context.binding) &&
        Object.isFrozen(a.context.grant) &&
        Object.isFrozen(a.context),
    ).toBe(true);
    a.enterTransaction();
    b.enterTransaction();
    expect(p.enterTransaction).toHaveBeenNthCalledWith(1, a.context);
    expect(p.enterTransaction).toHaveBeenNthCalledWith(2, b.context);
  });
  it('exports explicit mutation/precommit checks and exact settlement without performing SQL', () => {
    const p = owner(),
      h = bindRecoveryLifecycle(input(), p);
    expect(() => h.beforeCommit()).toThrow();
    h.enterTransaction();
    h.afterRowLock();
    h.beforeFinalMutation();
    h.beforeCommit();
    expect(p.validate.mock.calls.map((args: unknown[]) => args[2])).toEqual([
      'AFTER_ROW_LOCK',
      'BEFORE_FINAL_MUTATION',
      'BEFORE_COMMIT',
    ]);
    h.settleTransaction({
      kind: 'COMMIT_CONFIRMED',
      evidenceId: 'driver:commit:1',
    });
    h.settleTransaction({
      kind: 'COMMIT_CONFIRMED',
      evidenceId: 'driver:commit:1',
    });
    expect(p.settleTransaction).toHaveBeenCalledTimes(1);
    expect(() =>
      h.settleTransaction({
        kind: 'ROLLBACK_CONFIRMED',
        evidenceId: 'different',
      }),
    ).toThrow();
  });
  it('submitted COMMIT and timeout cannot release a fence as rollback', async () => {
    const p = owner(),
      h = bindRecoveryLifecycle(input(), p);
    h.enterTransaction();
    h.beforeCommit();
    h.uncertain();
    expect(() =>
      h.settleTransaction({
        kind: 'ROLLBACK_CONFIRMED',
        evidenceId: 'later:rollback',
      }),
    ).toThrow();
    expect(() => h.enterTransaction()).toThrow();
    expect(p.settleTransaction).not.toHaveBeenCalled();
    const freshProof = Object.freeze({
      operator: 'synthetic-current-operator',
    });
    await expect(h.reconcileTransaction(freshProof)).resolves.toEqual({
      kind: 'COMMIT_CONFIRMED',
      evidenceId: 'operator:1',
    });
    expect(p.reconcileTransaction).toHaveBeenCalledWith(
      h.context,
      expect.anything(),
      freshProof,
    );
  });
  it('entry acknowledgement loss preserves the original identity and prevents re-entry', async () => {
    const p = owner();
    p.enterTransaction.mockImplementation(() => {
      throw Error('lost entry ack');
    });
    const h = bindRecoveryLifecycle(input(), p);
    expect(() => h.enterTransaction()).toThrow();
    expect(() => h.enterTransaction()).toThrow();
    expect(p.enterTransaction).toHaveBeenCalledTimes(1);
    await h.reconcileTransaction({ operator: 'synthetic' });
    expect(p.reconcileTransaction).toHaveBeenCalledWith(
      h.context,
      undefined,
      expect.anything(),
    );
  });
  it('denied mutation check retains the active ticket until confirmed rollback', () => {
    const p = owner(),
      h = bindRecoveryLifecycle(input(), p);
    h.enterTransaction();
    p.validate.mockImplementation(() => {
      throw Error('expired fixture permit');
    });
    expect(() => h.beforeFinalMutation()).toThrow();
    expect(p.settleTransaction).not.toHaveBeenCalled();
    h.settleTransaction({
      kind: 'ROLLBACK_CONFIRMED',
      evidenceId: 'driver:rollback:1',
    });
    expect(p.settleTransaction).toHaveBeenCalledTimes(1);
  });
});
