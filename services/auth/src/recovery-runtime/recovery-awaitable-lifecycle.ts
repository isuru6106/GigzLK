import { admissionUnavailable } from '../sessions/auth-admission-lock';
import { bindRecoveryLifecycle } from './recovery-lifecycle';
import type {
  RecoveryLifecycleContext,
  RecoverySettlement,
} from './recovery-lifecycle';
import type { RecoveryDriverLifecycle } from './recovery-driver';
import { snapshotRecoveryReceipt } from './recovery-receipt';
import type { RecoveryReceipt } from './recovery-receipt';

export type RecoveryJournalReference = RecoveryReceipt;
export interface RecoveryAwaitableJournal {
  // Reference is allocated BEFORE entry, including lost entry acknowledgements.
  enter(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
  ): Promise<void>;
  settle(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
    outcome: RecoverySettlement,
  ): Promise<void>;
  uncertain(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
  ): Promise<void>;
  reconcile(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
    proof: unknown,
  ): Promise<RecoverySettlement>;
}
export interface RecoveryLocalAuthority {
  validate(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
    stage: 'AFTER_ROW_LOCK' | 'BEFORE_FINAL_MUTATION' | 'BEFORE_COMMIT',
  ): void;
  remainingMs(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
  ): number;
  assertDisclosure(
    context: RecoveryLifecycleContext,
    reference: RecoveryJournalReference,
  ): void;
}
function synchronous(run: () => unknown) {
  const result = run();
  if (result !== undefined) {
    if (typeof (result as { then?: unknown })?.then === 'function')
      void Promise.resolve(result).catch(() => {});
    throw admissionUnavailable();
  }
}

// Durable I/O is awaited only before acquisition or after native settlement.
// No accepting authority, journal implementation or normal provider is fabricated.
export function bindAwaitableRecoveryLifecycle(
  input: Parameters<typeof bindRecoveryLifecycle>[0],
  reference: RecoveryJournalReference,
  journal: RecoveryAwaitableJournal,
  authority: RecoveryLocalAuthority,
) {
  const context = bindRecoveryLifecycle(input).context;
  const receipt = snapshotRecoveryReceipt(reference);
  const owner = Object.freeze({
    enter: journal.enter.bind(journal),
    settle: journal.settle.bind(journal),
    uncertain: journal.uncertain.bind(journal),
    reconcile: journal.reconcile.bind(journal),
    validate: authority.validate.bind(authority),
    remaining: authority.remainingMs.bind(authority),
    disclosure: authority.assertDisclosure.bind(authority),
  });
  let state:
    | 'NEW'
    | 'ENTERING'
    | 'ACTIVE'
    | 'SUBMITTED'
    | 'UNCERTAIN'
    | 'SETTLING'
    | 'SETTLED' = 'NEW';
  let known: RecoverySettlement | undefined,
    reconciling = false;
  const evidence = (value: RecoverySettlement) => {
    if (
      !value ||
      !['COMMIT_CONFIRMED', 'ROLLBACK_CONFIRMED'].includes(value.kind) ||
      typeof value.evidenceId !== 'string' ||
      !value.evidenceId.length ||
      value.evidenceId.length > 255 ||
      (value.kind === 'COMMIT_CONFIRMED' &&
        value.evidenceId !== receipt.evidenceId)
    )
      throw admissionUnavailable();
    return Object.freeze({ kind: value.kind, evidenceId: value.evidenceId });
  };
  const validate = (
    stage: Parameters<RecoveryLocalAuthority['validate']>[2],
  ) => {
    if (state !== 'ACTIVE') throw admissionUnavailable();
    synchronous(() => owner.validate(context, receipt, stage));
  };
  const lifecycle: RecoveryDriverLifecycle = Object.freeze({
    context,
    async enterTransaction() {
      if (state !== 'NEW') throw admissionUnavailable();
      state = 'ENTERING';
      try {
        await owner.enter(context, receipt);
        state = 'ACTIVE';
      } catch (error) {
        state = 'UNCERTAIN';
        throw error;
      }
    },
    afterRowLock: () => validate('AFTER_ROW_LOCK'),
    beforeFinalMutation: () => validate('BEFORE_FINAL_MUTATION'),
    beforeCommit() {
      validate('BEFORE_COMMIT');
      state = 'SUBMITTED';
    },
    async settleTransaction(value: RecoverySettlement) {
      if (
        reconciling ||
        state === 'ENTERING' ||
        state === 'NEW' ||
        state === 'SETTLING'
      )
        throw admissionUnavailable();
      const proof = evidence(value);
      if (
        known &&
        (known.kind !== proof.kind || known.evidenceId !== proof.evidenceId)
      )
        throw admissionUnavailable();
      if (state === 'SETTLED') return;
      if (proof.kind === 'ROLLBACK_CONFIRMED' && state !== 'ACTIVE')
        throw admissionUnavailable();
      if (
        proof.kind === 'COMMIT_CONFIRMED' &&
        state !== 'SUBMITTED' &&
        state !== 'UNCERTAIN'
      )
        throw admissionUnavailable();
      known = proof;
      state = 'SETTLING';
      try {
        await owner.settle(context, receipt, proof);
        state = 'SETTLED';
      } catch (error) {
        state = 'UNCERTAIN';
        throw error;
      }
    },
    async uncertain() {
      if (
        state === 'NEW' ||
        state === 'ENTERING' ||
        state === 'SETTLED' ||
        state === 'SETTLING' ||
        reconciling
      )
        throw admissionUnavailable();
      state = 'UNCERTAIN';
      await owner.uncertain(context, receipt);
    },
    async reconcileTransaction(proof: unknown) {
      if (state !== 'UNCERTAIN' || reconciling) throw admissionUnavailable();
      reconciling = true;
      try {
        const outcome = evidence(
          await owner.reconcile(context, receipt, proof),
        );
        if (
          known &&
          (known.kind !== outcome.kind ||
            known.evidenceId !== outcome.evidenceId)
        )
          throw admissionUnavailable();
        known = outcome;
        state = 'SETTLED';
        return outcome;
      } finally {
        reconciling = false;
      }
    },
  });
  return Object.freeze({
    lifecycle,
    receipt,
    executionBudget: Object.freeze({
      remainingMs() {
        if (
          !['ACTIVE', 'SUBMITTED', 'SETTLED'].includes(state) ||
          (state === 'SETTLED' && known?.kind !== 'COMMIT_CONFIRMED')
        )
          throw admissionUnavailable();
        const remaining = owner.remaining(context, receipt);
        if (
          typeof remaining !== 'number' ||
          !Number.isFinite(remaining) ||
          remaining < 1
        ) {
          if (
            remaining &&
            typeof (remaining as { then?: unknown }).then === 'function'
          )
            void Promise.resolve(remaining).catch(() => {});
          throw admissionUnavailable();
        }
        return remaining;
      },
    }),
    afterCommit() {
      if (state !== 'SETTLED' || known?.kind !== 'COMMIT_CONFIRMED')
        throw admissionUnavailable();
      synchronous(() => owner.disclosure(context, receipt));
    },
    domainAttachmentReady: false as const,
  });
}
