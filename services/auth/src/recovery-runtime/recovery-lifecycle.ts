import { createHash } from 'node:crypto';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type { AdmissionFenceAuthorization } from '../sessions/auth-admission-fence.service';
import { canonicalUuid, text } from './recovery-wire';

// Proposed SERVER-ONLY composition contract. No production DI/provider selects
// it. An executor must bind beforeCommit to actual SQL submission, not merely
// to return from a Prisma transaction callback.
export type RecoveryLifecycleContext = Readonly<
  AdmissionFenceAuthorization & {
    operationId: string;
    invocationId: string;
    ownerFence: number;
  }
>;
export type RecoverySettlement = Readonly<{
  kind: 'COMMIT_CONFIRMED' | 'ROLLBACK_CONFIRMED';
  evidenceId: string;
}>;
export interface RecoveryLifecyclePort {
  enterTransaction(context: RecoveryLifecycleContext): unknown;
  validate(
    context: RecoveryLifecycleContext,
    ticket: unknown,
    stage: 'AFTER_ROW_LOCK' | 'BEFORE_FINAL_MUTATION' | 'BEFORE_COMMIT',
  ): void;
  settleTransaction(
    context: RecoveryLifecycleContext,
    ticket: unknown,
    evidence: RecoverySettlement,
  ): void;
  uncertain(context: RecoveryLifecycleContext, ticket: unknown): void;
  // Outside application locks, using independently current operator authority.
  // This method must authorize and persist exact original-ticket reconciliation.
  reconcileTransaction(
    context: RecoveryLifecycleContext,
    ticket: unknown,
    proof: unknown,
  ): Promise<RecoverySettlement>;
}
export class DenyRecoveryLifecycle implements RecoveryLifecyclePort {
  enterTransaction(): never {
    throw admissionUnavailable();
  }
  validate(): never {
    throw admissionUnavailable();
  }
  settleTransaction(): never {
    throw admissionUnavailable();
  }
  uncertain(): never {
    throw admissionUnavailable();
  }
  reconcileTransaction(): Promise<never> {
    return Promise.reject(admissionUnavailable());
  }
}

export function bindRecoveryLifecycle(
  input: AdmissionFenceAuthorization & {
    invocationId: string;
    ownerFence: number;
  },
  port: RecoveryLifecyclePort = new DenyRecoveryLifecycle(),
) {
  const b = input.binding,
    g = input.grant;
  if (
    !b ||
    !g ||
    !text(input.invocationId) ||
    !Number.isSafeInteger(input.ownerFence) ||
    input.ownerFence < 1 ||
    !text(b.callerIssuer) ||
    !text(b.contextBinding) ||
    b.audience !== 'MARKETPLACE' ||
    ![b.namespaceId, b.epoch, b.attemptComponent, g.grantId].every(
      canonicalUuid,
    ) ||
    ![g.workerIssuer, g.workerSubject, g.serviceAudience, g.grantIssuer].every(
      text,
    ) ||
    ['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(
      g.serviceAudience,
    ) ||
    g.action !== 'CANCEL_LOGIN' ||
    !Number.isSafeInteger(g.grantVersion) ||
    g.grantVersion < 1 ||
    g.grantVersion > 2147483647 ||
    !Number.isSafeInteger(g.issuedAtMs) ||
    g.issuedAtMs < 0 ||
    !Number.isSafeInteger(g.expiresAtMs) ||
    g.expiresAtMs <= g.issuedAtMs
  )
    throw admissionUnavailable();
  const binding = Object.freeze({
    callerIssuer: b.callerIssuer,
    audience: b.audience,
    contextBinding: b.contextBinding,
    namespaceId: b.namespaceId,
    epoch: b.epoch,
    attemptComponent: b.attemptComponent,
  });
  const grant = Object.freeze({
    workerIssuer: g.workerIssuer,
    workerSubject: g.workerSubject,
    serviceAudience: g.serviceAudience,
    grantIssuer: g.grantIssuer,
    grantId: g.grantId,
    grantVersion: g.grantVersion,
    action: g.action,
    issuedAtMs: g.issuedAtMs,
    expiresAtMs: g.expiresAtMs,
  });
  // Stable original Auth scope, independent of retry grant/permit/invocation.
  // This key is an identity, not authorization or a new cancellation wire field.
  const operationId = createHash('sha256')
    .update('gigzlk.auth.cancel.lifecycle.v1\0')
    .update(JSON.stringify(binding))
    .digest('hex');
  const context: RecoveryLifecycleContext = Object.freeze({
    binding,
    grant,
    operationId,
    invocationId: input.invocationId,
    ownerFence: input.ownerFence,
  });
  // Snapshot callable ownership too; no mutable global/request authority slot.
  const owner = Object.freeze({
    enter: port.enterTransaction.bind(port),
    validate: port.validate.bind(port),
    settle: port.settleTransaction.bind(port),
    uncertain: port.uncertain.bind(port),
    reconcile: port.reconcileTransaction.bind(port),
  });
  let ticket: unknown,
    state: 'NEW' | 'ACTIVE' | 'SUBMITTED' | 'UNCERTAIN' | 'SETTLED' = 'NEW';
  let settled: RecoverySettlement | undefined,
    reconciling = false;
  const evidence = (value: RecoverySettlement): RecoverySettlement => {
    if (
      !value ||
      !['COMMIT_CONFIRMED', 'ROLLBACK_CONFIRMED'].includes(value.kind) ||
      !text(value.evidenceId)
    )
      throw admissionUnavailable();
    return Object.freeze({ kind: value.kind, evidenceId: value.evidenceId });
  };
  const active = () => {
    if (state !== 'ACTIVE') throw admissionUnavailable();
  };
  return Object.freeze({
    context,
    enterTransaction() {
      if (state !== 'NEW') throw admissionUnavailable();
      state = 'UNCERTAIN'; // Lost entry acknowledgement cannot authorize re-entry.
      ticket = owner.enter(context);
      state = 'ACTIVE';
    },
    afterRowLock() {
      active();
      owner.validate(context, ticket, 'AFTER_ROW_LOCK');
    },
    beforeFinalMutation() {
      active();
      owner.validate(context, ticket, 'BEFORE_FINAL_MUTATION');
    },
    beforeCommit() {
      active();
      owner.validate(context, ticket, 'BEFORE_COMMIT');
      // Caller must immediately submit COMMIT. Conservatively treat even a
      // synchronous dispatch failure as possibly submitted until reconciled.
      state = 'SUBMITTED';
    },
    settleTransaction(value: RecoverySettlement) {
      if (reconciling) throw admissionUnavailable();
      const proof = evidence(value);
      if (state === 'SETTLED') {
        if (
          settled?.kind !== proof.kind ||
          settled.evidenceId !== proof.evidenceId
        )
          throw admissionUnavailable();
        return;
      }
      if (
        (proof.kind === 'COMMIT_CONFIRMED' &&
          state !== 'SUBMITTED' &&
          state !== 'UNCERTAIN') ||
        (proof.kind === 'ROLLBACK_CONFIRMED' && state !== 'ACTIVE')
      )
        throw admissionUnavailable();
      owner.settle(context, ticket, proof);
      settled = proof;
      state = 'SETTLED';
    },
    uncertain() {
      if (state === 'NEW' || state === 'SETTLED' || reconciling)
        throw admissionUnavailable();
      owner.uncertain(context, ticket);
      state = 'UNCERTAIN';
    },
    async reconcileTransaction(proof: unknown) {
      if (state !== 'UNCERTAIN' || reconciling) throw admissionUnavailable();
      reconciling = true;
      try {
        const outcome = evidence(await owner.reconcile(context, ticket, proof));
        settled = outcome;
        state = 'SETTLED';
        return outcome;
      } finally {
        reconciling = false;
      }
    },
  });
}
