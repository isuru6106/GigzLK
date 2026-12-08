import { createHash, randomUUID } from 'node:crypto';
import { BUSINESS_KEY_FORMAT, canonical as encoded, stableBusinessIdentity, audiencePolicy, registeredWorker, serverText } from './identity.mjs';

// Exact structural owners for #293 RecoveryLifecyclePort and #294
// CustodyTransactionLifecycle. This file is never selected by runtime providers.
const denied = () => Error('JNP lifecycle unavailable');
const digest = value => createHash('sha256').update(value).digest('hex');
const stages = new Set(['reserve', 'prepare', 'disable', 'claim', 'disable-and-claim', 'current', 'disabled', 'complete']);
const validations = new Set(['AFTER_ROW_LOCK', 'BEFORE_FINAL_MUTATION', 'BEFORE_COMMIT']);
function snapshotClaim(claim) {
  const b = claim?.binding, a = b?.admission;
  if (!a || !serverText(claim.jobId) || !Number.isSafeInteger(claim.fence) || claim.fence < 1) throw denied();
  // Copy only the already validated dependency claim fields, never arbitrary metadata.
  return Object.freeze({ jobId: claim.jobId, fence: claim.fence, binding: Object.freeze({
    callerIssuer: b.callerIssuer, serviceAudience: b.serviceAudience, application: b.application,
    contextBinding: b.contextBinding, operationId: b.operationId, bffEpoch: b.bffEpoch,
    selectionGeneration: b.selectionGeneration, operationFence: b.operationFence,
    admission: Object.freeze({ namespaceId: a.namespaceId, epoch: a.epoch, attemptComponent: a.attemptComponent }),
  }) });
}
export function createLifecycleAdapters(options) {
  const { fence, epoch, settlementMarginMs: margin, phase, now = () => performance.now(),
    assertCurrentAuthority, assertDisclosureAuthority, reconcileAuthority } = options;
  if (![assertCurrentAuthority, assertDisclosureAuthority, reconcileAuthority].every(fn => typeof fn === 'function') ||
      !Number.isSafeInteger(margin) || margin < 1 || margin >= 1000 || typeof phase?.remainingMs !== 'function') throw denied();
  const original = snapshotClaim(options.original);
  const businessKey = stableBusinessIdentity(original.binding);
  const registration = audiencePolicy(options.audiencePolicy, original.binding);
  const pre = { ...original.binding }; delete pre.admission;
  const authReference = Object.freeze({ callerIssuer: original.binding.callerIssuer, audience: 'MARKETPLACE',
    contextBinding: original.binding.contextBinding, namespaceId: original.binding.admission.namespaceId,
    epoch: original.binding.admission.epoch, attemptComponent: original.binding.admission.attemptComponent });
  const tickets = new WeakMap();
  const authOwners = new Map();
  const synchronousAuthority = (callback, association) => {
    if (callback.constructor?.name === 'AsyncFunction') throw denied();
    const result = callback(association);
    if (result !== undefined) {
      // Never accept a pending authority promise as a synchronous local decision.
      if (typeof result?.then === 'function') void Promise.resolve(result).catch(() => {});
      throw denied();
    }
  };
  let last = -Infinity;
  const clock = () => { const t = now(); if (!Number.isFinite(t) || t < last) throw denied(); last = t; return t; };
  const remaining = permit => {
    const value = Math.floor(Math.min(1500, phase.remainingMs(), fence.remainingMs(permit) - margin));
    if (!Number.isFinite(value) || value <= 0) throw denied(); return value;
  };
  const key = context => encoded(context);
  const get = (context, capability) => {
    const tx = tickets.get(capability);
    if (!tx || tx.contextKey !== key(context)) throw denied(); return tx;
  };
  const check = tx => {
    synchronousAuthority(assertCurrentAuthority, tx.association);
    const left = Math.floor(Math.min(remaining(tx.permit), tx.end - clock()));
    if (!Number.isFinite(left) || left <= 0) throw denied();
    return left;
  };
  const enter = (context, domain, operationId, invocationId, ownerFence, association) => {
    synchronousAuthority(assertCurrentAuthority, association);
    const permit = fence.issue({ operationId, invocationId, ownerFence }, epoch, 1000);
    const end = clock() + remaining(permit);
    const entry = fence.enterTransaction(permit, association); // Journal association atomically with entry.
    const capability = Object.freeze({});
    const tx = { domain, entry, permit, end, contextKey: key(context), association, state: 'ACTIVE', proof: null, reconciling: false };
    tickets.set(capability, tx); return capability;
  };
  const validate = (context, capability, stage) => {
    const tx = get(context, capability);
    if (!validations.has(stage) || tx.state !== 'ACTIVE' || tx.reconciling) throw denied();
    check(tx);
    if (stage === 'BEFORE_COMMIT') tx.state = 'SUBMITTED'; // No awaited work may precede SQL submission.
  };
  const settle = (context, capability, proof) => {
    const tx = get(context, capability);
    if (tx.reconciling || !proof || !['COMMIT_CONFIRMED', 'ROLLBACK_CONFIRMED'].includes(proof.kind)) throw denied();
    if (tx.state === 'SETTLED') { if (encoded(tx.proof) !== encoded(proof)) throw denied(); return; }
    if ((proof.kind === 'ROLLBACK_CONFIRMED' && tx.state !== 'ACTIVE') ||
        (proof.kind === 'COMMIT_CONFIRMED' && !['SUBMITTED', 'UNCERTAIN'].includes(tx.state))) throw denied();
    // Authoritative settlement records even after expiry; never relabel known commit.
    fence.settleTransaction(tx.entry, proof); tx.proof = Object.freeze({ ...proof }); tx.state = 'SETTLED';
  };
  const uncertain = (context, capability) => {
    const tx = get(context, capability);
    if (tx.state === 'SETTLED' || tx.reconciling) throw denied();
    fence.uncertain(tx.entry); tx.state = 'UNCERTAIN';
  };
  const disclose = (context, capability) => {
    const tx = get(context, capability);
    if (tx.state !== 'SETTLED' || tx.proof?.kind !== 'COMMIT_CONFIRMED') throw denied();
    check(tx); synchronousAuthority(assertDisclosureAuthority, tx.association);
  };
  const reconcile = async (context, capability, proof) => {
    const tx = get(context, capability);
    if (tx.state !== 'UNCERTAIN' || tx.reconciling || proof == null) throw denied();
    tx.reconciling = true;
    try {
      const outcome = await fence.reconcile(tx.entry, entry => reconcileAuthority(tx.association, entry, proof));
      tx.proof = outcome; tx.state = 'SETTLED'; return outcome;
    } finally { tx.reconciling = false; }
  };
  const authPort = Object.freeze({
    enterTransaction(context) {
      if (encoded(context.binding) !== encoded(authReference) || context.ownerFence !== original.fence ||
          !registeredWorker(context.grant, registration) ||
          context.operationId !== digest('gigzlk.auth.cancel.lifecycle.v1\0' + JSON.stringify(authReference)) ||
          authOwners.has(key(context))) throw denied();
      const g = context.grant;
      const association = Object.freeze({ identityFormat: BUSINESS_KEY_FORMAT, domain: 'AUTH', businessKey, original,
        authOperationId: context.operationId, invocationId: context.invocationId, ownerFence: context.ownerFence,
        grant: Object.freeze({ workerIssuer: g.workerIssuer, workerSubject: g.workerSubject, serviceAudience: g.serviceAudience,
          grantIssuer: g.grantIssuer, grantId: g.grantId, grantVersion: g.grantVersion, action: g.action,
          issuedAtMs: g.issuedAtMs, expiresAtMs: g.expiresAtMs }) });
      const capability = enter(context, 'AUTH', 'auth:' + context.operationId, context.invocationId, context.ownerFence, association);
      authOwners.set(key(context), capability); return capability;
    },
    validate, settleTransaction: settle, uncertain, reconcileTransaction: reconcile,
  });
  const bffPort = Object.freeze({ enterTransaction(context) {
    if (!stages.has(context.operation) || ![encoded(pre), encoded(original.binding)].includes(encoded(context.binding)) ||
        (context.claim !== null && encoded(context.claim) !== encoded(original)) ||
        (['current', 'disabled', 'complete'].includes(context.operation) && !context.claim)) throw denied();
    // Every read/write transaction gets a new invocation, but the business/stage key remains stable.
    const invocationId = randomUUID();
    const association = Object.freeze({ identityFormat: BUSINESS_KEY_FORMAT, domain: 'BFF', businessKey, original, stage: context.operation, invocationId, ownerFence: original.fence });
    const capability = enter(context, 'BFF', `bff:${businessKey}:${context.operation}`, invocationId, original.fence, association);
    const tx = get(context, capability);
    return Object.freeze({
      afterRowLock: () => validate(context, capability, 'AFTER_ROW_LOCK'),
      beforeFinalMutation: () => validate(context, capability, 'BEFORE_FINAL_MUTATION'),
      beforeCommit: () => validate(context, capability, 'BEFORE_COMMIT'),
      settleTransaction(outcome) {
        if (!['NOT_STARTED', 'ROLLBACK_CONFIRMED', 'COMMIT_CONFIRMED'].includes(outcome)) throw denied();
        settle(context, capability, { kind: outcome === 'NOT_STARTED' ? 'ROLLBACK_CONFIRMED' : outcome,
          evidenceId: `${outcome === 'NOT_STARTED' ? 'not-started' : 'ack'}:${tx.entry.permitId}` });
      },
      afterCommit: () => disclose(context, capability), uncertain: () => uncertain(context, capability),
    });
  } });
  return Object.freeze({ authPort, bffPort, original, authReference, businessKey,
    authRemainingMs(context) {
      const tx = get(context, authOwners.get(key(context)));
      if (!['ACTIVE', 'SUBMITTED', 'SETTLED'].includes(tx.state) ||
          (tx.state === 'SETTLED' && tx.proof?.kind !== 'COMMIT_CONFIRMED')) throw denied();
      // Read-only query of THIS ticket: phase, permit-minus-margin and the
      // captured entry horizon. Never issue/renew a permit or restart a clock.
      return check(tx);
    },
    afterAuthCommit(context) { disclose(context, authOwners.get(key(context))); },
    async reconcileRetained(entry, proof) {
      const association = fence.entryContext(entry);
      if (!association || association.identityFormat !== BUSINESS_KEY_FORMAT || association.businessKey !== businessKey ||
          encoded(association.original) !== encoded(original) || association.invocationId !== entry.invocationId ||
          association.ownerFence !== entry.ownerFence || association.original.fence !== entry.ownerFence || proof == null ||
          (association.domain === 'BFF' && (!stages.has(association.stage) || entry.operationId !== `bff:${businessKey}:${association.stage}`)) ||
          (association.domain === 'AUTH' && entry.operationId !== 'auth:' + association.authOperationId) ||
          !['AUTH', 'BFF'].includes(association.domain)) throw denied();
      // Fresh operator authority is separate from expired invocation/grant/permit.
      return fence.reconcile(entry, row => reconcileAuthority(association, row, proof));
    },
    domainAttachmentReady: false,
  });
}
