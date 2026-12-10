import 'server-only';
import { sameAdmission, sameBinding } from '../auth/orchestrator.ts';
import type { Claim, Dependencies, Grant } from '../auth/ports.ts';
import type { PhaseBudget } from '../auth/jnp-deadline.ts';
import type { PublisherSelection, SessionState } from './cancel-listing.ts';

// Bridge to merged BFF custody/Auth session ports. No CANCEL_LOGIN or
// CANCEL_ADMISSION call is made while cancelling a Marketplace listing.
export function createListingSessionState(options: Readonly<{
  deps: Dependencies;
  grantFor(selection: PublisherSelection, budget: PhaseBudget): Promise<Grant>;
  recoveryFor(selection: PublisherSelection, budget: PhaseBudget): Promise<Claim | null>;
}>) {
  const { deps } = options;
  const grantFor = options.grantFor.bind(options), recoveryFor = options.recoveryFor.bind(options);
  return async (selection: PublisherSelection, budget: PhaseBudget): Promise<SessionState> => {
    try {
      budget.assertCurrent();
      const grant = await grantFor(selection, budget);
      if (grant.kind !== 'AUTHENTICATED' || grant.authenticatedContextId !== selection.contextId ||
          grant.binding.bffEpoch !== selection.epoch || grant.binding.operationFence !== selection.fence) return 'RECOVERY_PENDING';
      const recovery = await recoveryFor(selection, budget);
      if (recovery) {
        if (!('admission' in recovery.binding) || !sameAdmission(recovery.binding, grant.binding)) return 'RECOVERY_PENDING';
        // A committed original-scope disabling proof is different from a missing
        // selection or unavailable key/store. Only the former says quarantined.
        return await deps.store.isDisabledForRecovery(recovery) ? 'QUARANTINED' : 'RECOVERY_PENDING';
      }
      const currentSelection = () => deps.store.select(grant);
      const before = await currentSelection();
      const valid = (value: typeof before) => !!value && value.authenticatedContextId === selection.contextId &&
        sameBinding(value.binding, grant.binding) && value.sessionId === selection.sessionId &&
        value.accessToken === selection.accessToken && value.accessExpiresAt > deps.now();
      if (!valid(before)) return 'RECOVERY_PENDING';
      const status = await deps.auth.current(grant.binding, selection.accessToken); budget.assertCurrent();
      if (status.status === 'INVALID') return 'INVALID';
      if (status.status !== 'ACTIVE' || status.audience !== 'marketplace' || status.sessionId !== selection.sessionId) return 'RECOVERY_PENDING';
      const after = await currentSelection(); budget.assertCurrent();
      return valid(after) ? 'ACTIVE' : 'RECOVERY_PENDING';
    } catch { return 'RECOVERY_PENDING'; }
  };
}
