import { bindAwaitableRecoveryLifecycle } from './recovery-awaitable-lifecycle';
import type {
  RecoveryAwaitableJournal,
  RecoveryLocalAuthority,
} from './recovery-awaitable-lifecycle';
import type { RecoverySettlement } from './recovery-lifecycle';

describe('awaitable Auth recovery lifecycle', () => {
  const uuid = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  function fixture() {
    const input = {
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
    const reference = {
      ticketId: uuid(6),
      operationKey: 'a'.repeat(64),
      scopeHash: 'b'.repeat(64),
      evidenceId: 'receipt',
    };
    const committed: RecoverySettlement = {
      kind: 'COMMIT_CONFIRMED',
      evidenceId: reference.evidenceId,
    };
    const journal: jest.Mocked<RecoveryAwaitableJournal> = {
      enter: jest.fn().mockResolvedValue(undefined),
      settle: jest.fn().mockResolvedValue(undefined),
      uncertain: jest.fn().mockResolvedValue(undefined),
      reconcile: jest.fn().mockResolvedValue(committed),
    };
    const authority: jest.Mocked<RecoveryLocalAuthority> = {
      validate: jest.fn(),
      remainingMs: jest.fn().mockReturnValue(500),
      assertDisclosure: jest.fn(),
    };
    const binding = bindAwaitableRecoveryLifecycle(
      input,
      reference,
      journal,
      authority,
    );
    return {
      input,
      reference,
      committed,
      journal,
      authority,
      binding,
      lifecycle: binding.lifecycle,
    };
  }
  it('awaits durable entry and refuses concurrent or replacement admission', async () => {
    const f = fixture();
    let release!: () => void;
    f.journal.enter.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = f.lifecycle.enterTransaction();
    expect(() => f.binding.executionBudget.remainingMs()).toThrow();
    await expect(f.lifecycle.enterTransaction()).rejects.toThrow();
    release();
    await pending;
    expect(f.binding.executionBudget.remainingMs()).toBe(500);
    expect(f.journal.enter.mock.calls).toHaveLength(1);
  });
  it('withholds disclosure until journal settlement completes and denies expired current authority', async () => {
    const f = fixture();
    await f.lifecycle.enterTransaction();
    f.lifecycle.beforeCommit();
    let release!: () => void;
    f.journal.settle.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = f.lifecycle.settleTransaction(f.committed);
    expect(() => f.binding.afterCommit()).toThrow();
    expect(() => f.binding.executionBudget.remainingMs()).toThrow();
    release();
    await pending;
    f.binding.afterCommit();
    f.authority.remainingMs.mockReturnValue(0);
    expect(() => f.binding.executionBudget.remainingMs()).toThrow();
    f.authority.assertDisclosure.mockImplementation(() => {
      throw Error('Revoked');
    });
    expect(() => f.binding.afterCommit()).toThrow();
  });
  it('retains original immutable reference after entry acknowledgement loss', async () => {
    const f = fixture();
    f.reference.ticketId = uuid(99);
    f.input.binding.contextBinding = 'changed';
    f.journal.enter.mockRejectedValue(Error('Entry ACK lost'));
    await expect(f.lifecycle.enterTransaction()).rejects.toThrow();
    await expect(f.lifecycle.enterTransaction()).rejects.toThrow();
    await f.lifecycle.uncertain();
    expect(f.journal.uncertain.mock.calls[0][1].ticketId).toBe(uuid(6));
    expect(f.lifecycle.context.binding.contextBinding).toBe('ctx');
  });
  it('preserves known commit through failed journal acknowledgement and forbids contradictory settlement', async () => {
    const f = fixture();
    await f.lifecycle.enterTransaction();
    f.lifecycle.beforeCommit();
    f.journal.settle.mockRejectedValue(Error('Journal lost'));
    await expect(f.lifecycle.settleTransaction(f.committed)).rejects.toThrow();
    await expect(
      f.lifecycle.settleTransaction({
        kind: 'ROLLBACK_CONFIRMED',
        evidenceId: 'wrong',
      }),
    ).rejects.toThrow();
    await f.lifecycle.reconcileTransaction({ fresh: true });
    f.binding.afterCommit();
    await expect(
      f.lifecycle.reconcileTransaction({ fresh: true }),
    ).rejects.toThrow();
  });
  it('rejects promise-returning synchronous validation instead of running network work under locks', async () => {
    const f = fixture();
    await f.lifecycle.enterTransaction();
    f.authority.validate.mockReturnValue(Promise.resolve() as unknown as void);
    expect(() => f.lifecycle.beforeCommit()).toThrow();
  });
});
