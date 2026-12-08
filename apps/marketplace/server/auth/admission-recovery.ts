import 'server-only';
import type { AdmissionBinding, AdmissionCancellationScope, AdmissionRecoveryAuthorization, Claim } from './ports.ts';

export const cancellationRegistration = Object.freeze({
  action: 'CANCEL_LOGIN', scope: 'EXACT_ADMISSION', delegation: 'INDEPENDENT_WORKER',
} as const);
export function registrationFor(action: 'CANCEL_ADMISSION'): typeof cancellationRegistration {
  if (action !== 'CANCEL_ADMISSION') throw Error('Recovery unavailable');
  return cancellationRegistration;
}
export const canonicalUuid = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export const wireText = (value: unknown): value is string => typeof value === 'string' &&
  value.length > 0 && value.length <= 255 && value.trim() === value &&
  !Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
export function admissionReference(binding: AdmissionBinding): AdmissionCancellationScope {
  const a = binding.admission;
  if (!wireText(binding.callerIssuer) || !wireText(binding.contextBinding) || binding.application !== 'MARKETPLACE' ||
    !a || 'attemptId' in a || ![a.namespaceId, a.epoch, a.attemptComponent].every(canonicalUuid)) throw Error('Recovery unavailable');
  return Object.freeze({ callerIssuer: binding.callerIssuer, audience: binding.application,
    contextBinding: binding.contextBinding, namespaceId: a.namespaceId, epoch: a.epoch, attemptComponent: a.attemptComponent });
}

// Copy before any asynchronous store/signing/network wait. No nested object
// belonging to an authority implementation or worker caller is retained.
export function snapshotAdmissionRecovery(claim: Claim, input: AdmissionRecoveryAuthorization): AdmissionRecoveryAuthorization {
  if (!input || !claim || !('admission' in claim.binding)) throw Error('Recovery unavailable');
  const b = claim.binding;
  admissionReference(b);
  const registration = registrationFor(input.localAction);
  if (!input.registration || Object.keys(registration).some(key =>
    input.registration[key as keyof typeof registration] !== registration[key as keyof typeof registration])) throw Error('Recovery unavailable');
  const worker = input.worker;
  if (!worker || ![worker.issuer, worker.subject, worker.serviceAudience, worker.grantIssuer].every(wireText) ||
    ['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(worker.serviceAudience) ||
    !canonicalUuid(input.grantId) || !Number.isSafeInteger(input.grantVersion) || input.grantVersion < 1 || input.grantVersion > 2147483647 ||
    !wireText(claim.jobId) || !Number.isSafeInteger(claim.fence) || claim.fence < 0 ||
    ![b.serviceAudience, b.operationId, b.bffEpoch].every(wireText) ||
    !Number.isSafeInteger(b.selectionGeneration) || b.selectionGeneration < 0 ||
    !Number.isSafeInteger(b.operationFence) || b.operationFence < 0) throw Error('Recovery unavailable');
  const binding: AdmissionBinding = Object.freeze({ callerIssuer: b.callerIssuer, serviceAudience: b.serviceAudience,
    application: b.application, contextBinding: b.contextBinding, operationId: b.operationId, bffEpoch: b.bffEpoch,
    selectionGeneration: b.selectionGeneration, operationFence: b.operationFence,
    admission: Object.freeze({ namespaceId: b.admission.namespaceId, epoch: b.admission.epoch, attemptComponent: b.admission.attemptComponent }) });
  const owned = input.claim;
  if (!owned || owned.jobId !== claim.jobId || owned.fence !== claim.fence || !owned.binding ||
    (['callerIssuer', 'serviceAudience', 'application', 'contextBinding', 'operationId', 'bffEpoch', 'selectionGeneration', 'operationFence'] as const)
      .some(key => owned.binding[key] !== binding[key]) ||
    !('admission' in owned.binding) || !owned.binding.admission || 'attemptId' in owned.binding.admission ||
    owned.binding.admission.namespaceId !== binding.admission.namespaceId ||
    owned.binding.admission.epoch !== binding.admission.epoch ||
    owned.binding.admission.attemptComponent !== binding.admission.attemptComponent) throw Error('Recovery unavailable');
  return Object.freeze({ claim: Object.freeze({ binding, jobId: claim.jobId, fence: claim.fence }),
    localAction: 'CANCEL_ADMISSION', registration,
    worker: Object.freeze({ issuer: worker.issuer, subject: worker.subject, serviceAudience: worker.serviceAudience, grantIssuer: worker.grantIssuer }),
    grantId: input.grantId, grantVersion: input.grantVersion });
}
