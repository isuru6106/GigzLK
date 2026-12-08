import { createHash } from 'node:crypto';

export const BUSINESS_KEY_FORMAT = 'JNP-BINDING-V2';
export const canonical = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
export const serverText = value => typeof value === 'string' && value.length > 0 && value.length <= 255 &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const audience = value => serverText(value) && !['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(value);
const deny = () => Error('JNP identity or registration denied');

export function stableBusinessIdentity(binding) {
  const a = binding?.admission;
  if (!binding || !a || binding.application !== 'MARKETPLACE' ||
      ![binding.callerIssuer, binding.contextBinding, binding.operationId, binding.bffEpoch].every(serverText) ||
      !audience(binding.serviceAudience) || ![a.namespaceId, a.epoch, a.attemptComponent].every(uuid) ||
      ![binding.selectionGeneration, binding.operationFence].every(n => Number.isSafeInteger(n) && n >= 0)) throw deny();
  // These are the immutable AdmissionBinding fields in #294. operationFence and
  // selectionGeneration are persisted original-operation fields, NOT Claim.fence.
  const immutable = { callerIssuer: binding.callerIssuer, serviceAudience: binding.serviceAudience,
    application: binding.application, contextBinding: binding.contextBinding, operationId: binding.operationId,
    bffEpoch: binding.bffEpoch, selectionGeneration: binding.selectionGeneration, operationFence: binding.operationFence,
    admission: { namespaceId: a.namespaceId, epoch: a.epoch, attemptComponent: a.attemptComponent } };
  return createHash('sha256').update('gigzlk.jnp.immutable-business-binding.v2\0').update(canonical(immutable)).digest('hex');
}

// The policy is trusted server-side composition configuration, supplied separately
// from claims/grants. Registry records reuse #294's caller/serviceAudience fields
// and #293's RecoveryRegistration metadata. No keys or request-derived defaults.
export function audiencePolicy(input, binding) {
  const bff = input?.bff, worker = input?.recoveryWorker;
  if (!bff || !worker || !audience(bff.expectedAudience) || !audience(worker.expectedAudience) ||
      !Array.isArray(bff.registrations) || !bff.registrations.length || bff.registrations.length > 16 ||
      !Array.isArray(worker.registrations) || !worker.registrations.length || worker.registrations.length > 16) throw deny();
  const bffRegistrations = bff.registrations.map(record => {
    if (!record || !serverText(record.callerIssuer) || !audience(record.serviceAudience)) throw deny();
    return Object.freeze({ callerIssuer: record.callerIssuer, serviceAudience: record.serviceAudience });
  });
  const registrations = worker.registrations.map(record => {
    if (!record || ![record.issuer, record.subject, record.grantIssuer].every(serverText) || !audience(record.audience) ||
        record.action !== 'CANCEL_LOGIN' || record.scope !== 'EXACT_ADMISSION' || record.delegation !== 'INDEPENDENT_WORKER' ||
        record.method !== 'POST' || record.path !== '/internal/v1/auth/login/admissions/cancel') throw deny();
    return Object.freeze({ issuer: record.issuer, subject: record.subject, audience: record.audience, grantIssuer: record.grantIssuer,
      action: record.action, scope: record.scope, delegation: record.delegation, method: record.method, path: record.path });
  });
  if (binding.serviceAudience !== bff.expectedAudience || !bffRegistrations.some(record =>
    record.callerIssuer === binding.callerIssuer && record.serviceAudience === bff.expectedAudience) ||
    !registrations.some(record => record.audience === worker.expectedAudience)) throw deny();
  return Object.freeze({ bffAudience: bff.expectedAudience, workerAudience: worker.expectedAudience,
    bffRegistrations: Object.freeze(bffRegistrations), workerRegistrations: Object.freeze(registrations) });
}

export function registeredWorker(grant, policy) {
  return !!grant && grant.serviceAudience === policy.workerAudience && grant.action === 'CANCEL_LOGIN' &&
    uuid(grant.grantId) && Number.isSafeInteger(grant.grantVersion) && grant.grantVersion > 0 && grant.grantVersion <= 2147483647 &&
    Number.isSafeInteger(grant.issuedAtMs) && grant.issuedAtMs >= 0 && Number.isSafeInteger(grant.expiresAtMs) && grant.expiresAtMs > grant.issuedAtMs &&
    policy.workerRegistrations.some(record => record.issuer === grant.workerIssuer && record.subject === grant.workerSubject &&
      record.grantIssuer === grant.grantIssuer && record.audience === grant.serviceAudience && record.action === grant.action);
}
