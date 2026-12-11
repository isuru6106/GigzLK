// Explicit test composition. No application module imports this file.
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { protectedTransaction } from './transaction.ts';
import { createLifecycleAdapters } from './lifecycle-adapters.mjs';
import { bindSharedAuthAttachment } from '../../../../apps/marketplace/server/auth/shared-domain-attachment.ts';
import { BUSINESS_KEY_FORMAT, stableBusinessIdentity, audiencePolicy, canonical } from './identity.mjs';

export async function loadMemberHooks() {
  // Consume dependency files in place AFTER they are composed/merged. Never copy
  // their implementations into this additive Member 4 change.
  const bff = await import(new URL('../../../../apps/marketplace/server/auth/jnp-deadline.ts', import.meta.url).href);
  const inventory = await import(new URL('../../../../apps/marketplace/server/auth/jnp-pool-inventory.ts', import.meta.url).href);
  const requireAuth = createRequire(new URL('../../../../services/auth/package.json', import.meta.url));
  const auth = requireAuth('./dist/recovery-runtime/recovery-deadline.js');
  const lifecycle = requireAuth('./dist/recovery-runtime/recovery-lifecycle.js');
  const driver = requireAuth('./dist/recovery-runtime/recovery-driver.js');
  const awaitable = requireAuth('./dist/recovery-runtime/recovery-awaitable-lifecycle.js');
  const journal = requireAuth('./dist/recovery-runtime/recovery-postgres-journal.js');
  const receipts = requireAuth('./dist/recovery-runtime/recovery-receipt.js');
  if (typeof bff.PostgresAdmissionCustody !== 'function' || typeof lifecycle.bindRecoveryLifecycle !== 'function' ||
      typeof driver.createRecoveryDriverExecutor !== 'function') throw Error('Updated lifecycle/SQL-driver dependencies required');
  return Object.freeze({ ...bff, ...inventory, RecoveryDeadline: auth.RecoveryDeadline, ...lifecycle, ...driver, ...awaitable, ...journal, ...receipts,
    RecoveryDriverPool: requireAuth('pg').Pool,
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
  let fingerprint, policy;
  try {
    fingerprint = stableBusinessIdentity(original.binding);
    policy = audiencePolicy(configuration.audiencePolicy, original.binding);
  } catch (error) { coordinator.failClosed(); throw error; }
  const trustedAudiencePolicy = Object.freeze({ bff: Object.freeze({ expectedAudience: policy.bffAudience, registrations: policy.bffRegistrations }),
    recoveryWorker: Object.freeze({ expectedAudience: policy.workerAudience, registrations: policy.workerRegistrations }) });
  const stages = new Set(['bff-claim', 'bff-disabled', 'auth-cancel', 'bff-complete']);
  const { fence, epoch, settlementMarginMs } = configuration;
  const bindAuth = (grant, phase, authority) => {
    const adapters = createLifecycleAdapters({ ...authority, audiencePolicy: trustedAudiencePolicy, fence, epoch, settlementMarginMs, original, phase, now: configuration.now });
    const lifecycle = hooks.bindRecoveryLifecycle({ binding: adapters.authReference, grant, invocationId: randomUUID(), ownerFence: original.fence }, adapters.authPort);
    return Object.freeze({ lifecycle, executionBudget: Object.freeze({ remainingMs: () => adapters.authRemainingMs(lifecycle.context) }),
      afterCommit: () => adapters.afterAuthCommit(lifecycle.context), reconcileRetained: adapters.reconcileRetained, domainAttachmentReady: false });
  };
  return Object.freeze({ coordinator, original,
    async fixtureTransaction(stage, phase, acquire, run) {
      if (!stages.has(stage)) throw Error('Unsupported fixture transaction');
      const identity = { operationId: `${fingerprint}:${stage}`, invocationId: randomUUID(), ownerFence: original.fence };
      const permit = fence.issue(identity, epoch, 1000);
      return protectedTransaction({ fence, permit, settlementMarginMs, phase, acquire, run, now: configuration.now,
        association: { identityFormat: BUSINESS_KEY_FORMAT, businessKey: fingerprint, domain: 'FIXTURE', original, stage,
          invocationId: identity.invocationId, ownerFence: identity.ownerFence } });
    },
    lifecycleAdapters(phase, authority) {
      return createLifecycleAdapters({ ...authority, audiencePolicy: trustedAudiencePolicy, fence, epoch, settlementMarginMs, original, phase, now: configuration.now });
    },
    bindAuthLifecycle: bindAuth,
    authAttachment(phase, driverOptions, authority) {
      const { pool, expectedRole, expectedDatabase, config } = driverOptions;
      const invocations = [];
      return Object.freeze({ attachment: Object.freeze({ bind(authorization, receiverDeadline) {
        const binding = bindAuth(authorization.grant, phase, authority);
        if (canonical(authorization.binding) !== canonical(binding.lifecycle.context.binding)) throw Error('Original Auth scope mismatch');
        const executor = hooks.createRecoveryDriverExecutor({ pool, expectedRole, expectedDatabase, config,
          lifecycle: binding.lifecycle, receiverDeadline, executionBudget: binding.executionBudget, afterCommit: binding.afterCommit });
        invocations.push(Object.freeze({ executor, binding }));
        return executor;
      } }), invocations: () => Object.freeze([...invocations]), domainAttachmentReady: false });
    },
    sharedAuthAttachment(phase, factory, options, authority) {
      const invocations = [];
      return Object.freeze({ attachment: Object.freeze({ bind(authorization, receiverDeadline) {
        const binding = bindAuth(authorization.grant, phase, authority);
        if (canonical(authorization.binding) !== canonical(binding.lifecycle.context.binding)) throw Error('Original Auth scope mismatch');
        const attachment = bindSharedAuthAttachment(factory, { expectedRole: options.expectedRole, expectedDatabase: options.expectedDatabase, bind: () => binding });
        const executor = attachment.bind(authorization, receiverDeadline);
        invocations.push(Object.freeze({ executor, binding })); return executor;
      } }), invocations: () => Object.freeze([...invocations]), domainAttachmentReady: false });
    },
    settlementStatus() {
      // Neither pendingOperations()==0 nor a spent horizon is DB settlement proof.
      const unresolved = fence.unresolved().filter(entry => entry.operationId.startsWith(fingerprint + ':') ||
        fence.entryContext(entry)?.businessKey === fingerprint);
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
