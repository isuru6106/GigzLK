import { createHash } from 'node:crypto';
import { canonical, stableBusinessIdentity } from '../identity.mjs';
import { copyScope } from './postgres-fence.ts';
import { bindSharedAuthAttachment } from '../../../../../apps/marketplace/server/auth/shared-domain-attachment.ts';

// Auth exports are loaded from the actual built owner package by loadMemberHooks.
// No copied SQL/lifecycle implementation, accepting authority or normal DI wiring.
export function createPersistentRecoveryAttachment(
  hooks,
  {
    factory,
    store,
    operatorStore,
    entry: source,
    caller,
    operatorCaller,
    authority,
    expectedRole,
    expectedDatabase,
  },
) {
  const original = copyScope(source.original);
  const entry = Object.freeze({
    ticketId: source.ticketId,
    invocationId: source.invocationId,
    stage: 'auth-cancel',
    original,
  });
  const receipt = hooks.snapshotRecoveryReceipt({
    ticketId: entry.ticketId,
    operationKey: stableBusinessIdentity(original.binding),
    scopeHash: createHash('sha256').update(canonical(original)).digest('hex'),
    evidenceId: `auth:${entry.ticketId}`,
  });
  const journal = hooks.createPostgresRecoveryJournal(
    store,
    entry,
    caller,
    operatorStore
      ? { store: operatorStore, caller: operatorCaller }
      : undefined,
  );
  const invocations = [];
  const attachment = bindSharedAuthAttachment(factory, {
    expectedRole,
    expectedDatabase,
    bind(authorization) {
      const binding = hooks.bindAwaitableRecoveryLifecycle(
        {
          ...authorization,
          invocationId: entry.invocationId,
          ownerFence: original.fence,
        },
        receipt,
        journal,
        authority,
      );
      invocations.push(binding);
      return binding; // Preserve receipt through #300/#296.
    },
  });
  return Object.freeze({
    attachment,
    entry,
    receipt,
    journal,
    invocations: () => Object.freeze([...invocations]),
    domainAttachmentReady: false,
  });
}
