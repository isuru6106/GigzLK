// Explicit test composition. No application module imports this file.
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { protectedTransaction } from './transaction.ts';
import { createLifecycleAdapters } from './lifecycle-adapters.mjs';

export async function loadMemberHooks() {
  // Consume dependency files in place AFTER they are composed/merged. Never copy
  // their implementations into this additive Member 4 change.
  const bff = await import(new URL('../../../../apps/marketplace/server/auth/jnp-deadline.ts', import.meta.url).href);
  const inventory = await import(new URL('../../../../apps/marketplace/server/auth/jnp-pool-inventory.ts', import.meta.url).href);
  const auth = createRequire(import.meta.url)(fileURLToPath(new URL('../../../../services/auth/dist/recovery-runtime/recovery-deadline.js', import.meta.url)));
  const lifecycle = createRequire(import.meta.url)(fileURLToPath(new URL('../../../../services/auth/dist/recovery-runtime/recovery-lifecycle.js', import.meta.url)));
  if (typeof bff.PostgresAdmissionCustody !== 'function' || typeof lifecycle.bindRecoveryLifecycle !== 'function') throw Error('Updated lifecycle dependencies required');
  return Object.freeze({ ...bff, ...inventory, RecoveryDeadline: auth.RecoveryDeadline, ...lifecycle,
    domainAttachmentReady: false });
}

export function createExperimentInvocation(configuration, hooks) {
  if (configuration?.experiment !== 'JNP-CANCEL-01' || configuration?.disposableVerification !== true ||
      configuration?.activation !== false || !Number.isSafeInteger(configuration.settlementMarginMs) ||
      configuration.settlementMarginMs < 1 || configuration.settlementMarginMs >= 1000) throw Error('Explicit disposable verification configuration required');
  const profile = hooks.JNP_CANCEL_01_PROPOSAL;
  if (profile.preflight !== 500 || profile.request !== 1000 || profile.application !== 6500 ||
      profile.response !== 1000 || profile.completion !== 1000 || profile.reserve !== 1000 ||
      profile.total !== 11000 || profile.settlementObservation !== 4000) throw Error('Unexpected dependency profile');
  const coordinator = new hooks.JnpDeadline(configuration.claim, profile, configuration.now);
  const original = coordinator.claim;
  const fingerprint = createHash('sha256').update(JSON.stringify(original.binding)).digest('hex');
  const stages = new Set(['bff-claim', 'bff-disabled', 'auth-cancel', 'bff-complete']);
  const { fence, epoch, settlementMarginMs } = configuration;
  return Object.freeze({ coordinator, original,
    async fixtureTransaction(stage, phase, acquire, run) {
      if (!stages.has(stage)) throw Error('Unsupported fixture transaction');
      const identity = { operationId: `${fingerprint}:${stage}`, invocationId: randomUUID(), ownerFence: original.fence };
      const permit = fence.issue(identity, epoch, 1000);
      return protectedTransaction({ fence, permit, settlementMarginMs, phase, acquire, run, now: configuration.now });
    },
    lifecycleAdapters(phase, authority) {
      return createLifecycleAdapters({ ...authority, fence, epoch, settlementMarginMs, original, phase, now: configuration.now });
    },
    bindAuthLifecycle(grant, phase, authority) {
      const adapters = createLifecycleAdapters({ ...authority, fence, epoch, settlementMarginMs, original, phase, now: configuration.now });
      const lifecycle = hooks.bindRecoveryLifecycle({ binding: adapters.authReference, grant, invocationId: randomUUID(), ownerFence: original.fence }, adapters.authPort);
      return Object.freeze({ lifecycle, afterCommit: () => adapters.afterAuthCommit(lifecycle.context),
        reconcileRetained: adapters.reconcileRetained, domainAttachmentReady: false });
    },
    settlementStatus() {
      // Neither pendingOperations()==0 nor a spent horizon is DB settlement proof.
      const unresolved = fence.unresolved().filter(entry => entry.operationId.startsWith(fingerprint + ':') ||
        JSON.stringify(fence.entryContext(entry)?.original?.binding) === JSON.stringify(original.binding));
      return Object.freeze({ unresolved: Object.freeze(unresolved),
        observationRemainingMs: coordinator.settlementObservationRemainingMs(),
        settled: unresolved.length === 0 });
    },
    domainAttachmentReady: false,
  });
}

export function inventoryWithMember1(hooks, pools) {
  return hooks.collectPoolInventory(pools.map(({ id, replica, kind, pool }) => ({ id, replica, kind,
    configuredMax: pool.options.max, observed: hooks.readPgPool(pool) })));
}
