import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type { RecoveryAwaitableJournal } from './recovery-awaitable-lifecycle';
import type {
  RecoveryLifecycleContext,
  RecoverySettlement,
} from './recovery-lifecycle';
import { canonicalUuid, text } from './recovery-wire';

type Original = Readonly<{
  fence: number;
  binding: Readonly<{
    callerIssuer: string;
    application: string;
    contextBinding: string;
    admission: Readonly<{
      namespaceId: string;
      epoch: string;
      attemptComponent: string;
    }>;
  }>;
}>;
type Entry = Readonly<{
  ticketId: string;
  invocationId: string;
  stage: string;
  original: Original;
}>;
type Ticket = Readonly<{
  ticketId: string;
  invocationId: string;
  ownerFence: number;
  stage: string;
  operationKey: string;
  scopeHash: string;
}>;
export interface RecoveryPostgresJournalStore<
  E extends Entry,
  T extends Ticket,
> {
  enter(input: E): Promise<T>;
  read(ticketId: string): Promise<T | null>;
  confirm(ticket: T, evidence: RecoverySettlement, caller: string): Promise<T>;
  uncertain(ticket: T): Promise<void>;
  operatorRecovery(
    ticket: T,
    evidence: RecoverySettlement,
    caller: string,
    operationId: string,
  ): Promise<T>;
}

// Structural adapter to #297 PostgresFenceStore, with NO copied SQL, accepting
// authority or casts of listing scope into Auth admission scope. The supplied
// store independently validates current authority and all persisted ownership.
export function createPostgresRecoveryJournal<
  E extends Entry,
  T extends Ticket,
>(
  store: RecoveryPostgresJournalStore<E, T>,
  originalEntry: E,
  caller: string,
  recovery?: Readonly<{
    store: Pick<RecoveryPostgresJournalStore<E, T>, 'operatorRecovery'>;
    caller: string;
  }>,
): RecoveryAwaitableJournal {
  if (
    !text(caller) ||
    (recovery && !text(recovery.caller)) ||
    originalEntry.stage !== 'auth-cancel'
  )
    throw admissionUnavailable();
  const entry = JSON.parse(JSON.stringify(originalEntry)) as E;
  Object.freeze(entry.original.binding.admission);
  Object.freeze(entry.original.binding);
  Object.freeze(entry.original);
  Object.freeze(entry);
  const owner = Object.freeze({
    enter: store.enter.bind(store),
    read: store.read.bind(store),
    confirm: store.confirm.bind(store),
    uncertain: store.uncertain.bind(store),
    recover: recovery?.store.operatorRecovery.bind(recovery.store),
    recoveryCaller: recovery?.caller,
  });
  const scope = (
    context: RecoveryLifecycleContext,
    ref: Parameters<RecoveryAwaitableJournal['enter']>[1],
  ) => {
    const b = context.binding,
      a = entry.original.binding;
    if (
      ref.ticketId !== entry.ticketId ||
      context.invocationId !== entry.invocationId ||
      context.ownerFence !== entry.original.fence ||
      a.application !== 'MARKETPLACE' ||
      a.callerIssuer !== b.callerIssuer ||
      a.contextBinding !== b.contextBinding ||
      a.admission.namespaceId !== b.namespaceId ||
      a.admission.epoch !== b.epoch ||
      a.admission.attemptComponent !== b.attemptComponent
    )
      throw admissionUnavailable();
  };
  const exact = (
    t: T | null,
    ref: Parameters<RecoveryAwaitableJournal['enter']>[1],
  ) => {
    if (
      !t ||
      t.ticketId !== entry.ticketId ||
      t.invocationId !== entry.invocationId ||
      t.ownerFence !== entry.original.fence ||
      t.stage !== entry.stage ||
      t.operationKey !== ref.operationKey ||
      t.scopeHash !== ref.scopeHash
    )
      throw admissionUnavailable();
    return t;
  };
  return Object.freeze<RecoveryAwaitableJournal>({
    async enter(context, ref) {
      scope(context, ref);
      exact(await owner.enter(entry), ref);
    },
    async settle(context, ref, outcome) {
      scope(context, ref);
      await owner.confirm(
        exact(await owner.read(ref.ticketId), ref),
        outcome,
        caller,
      );
    },
    async uncertain(context, ref) {
      scope(context, ref);
      const ticket = await owner.read(ref.ticketId);
      if (ticket) await owner.uncertain(exact(ticket, ref)); // Absence never causes replacement entry.
    },
    async reconcile(context, ref, proof: unknown) {
      scope(context, ref);
      if (!owner.recover || !owner.recoveryCaller) throw admissionUnavailable();
      if (!proof || typeof proof !== 'object') throw admissionUnavailable();
      const value = proof as {
        operationId?: unknown;
        kind?: unknown;
        evidenceId?: unknown;
      };
      if (
        !canonicalUuid(value.operationId) ||
        !['COMMIT_CONFIRMED', 'ROLLBACK_CONFIRMED'].includes(
          String(value.kind),
        ) ||
        !text(value.evidenceId)
      )
        throw admissionUnavailable();
      const evidence: RecoverySettlement = Object.freeze({
        kind: value.kind as RecoverySettlement['kind'],
        evidenceId: value.evidenceId,
      });
      // Store's independently current settlement authority must authorize this
      // exact caller/ticket/evidence even for a repeated operation ID.
      await owner.recover(
        exact(await owner.read(ref.ticketId), ref),
        evidence,
        owner.recoveryCaller,
        value.operationId,
      );
      return evidence;
    },
  });
}
