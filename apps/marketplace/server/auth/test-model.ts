import type { AdmissionBinding, Binding, Dependencies, Grant, PreAdmissionBinding, Selection } from './ports.ts';
import { MarketplaceAuth, sameAdmission, sameBinding, sameOperation } from './orchestrator.ts';
import { cancellationRegistration } from './admission-recovery.ts';

// Test-only single-process model; no DB/encryption/real grants or wire transport.
export const origin = 'https://marketplace.example.test';
export const now = 1_800_000_000_000;
export const preBinding: PreAdmissionBinding = Object.freeze({ callerIssuer: 'urn:synthetic:marketplace-bff', serviceAudience: 'urn:synthetic:auth-internal', application: 'MARKETPLACE', contextBinding: 'synthetic-original-binding', operationId: 'synthetic-original-operation', bffEpoch: 'synthetic-bff-epoch', selectionGeneration: 3, operationFence: 7 });
export const namespace = Object.freeze({ namespaceId: '00000000-0000-4000-8000-000000000001', epoch: '00000000-0000-4000-8000-000000000002' });
export const prepared: AdmissionBinding = Object.freeze({ ...preBinding, admission: Object.freeze({ ...namespace, attemptComponent: '00000000-0000-4000-8000-000000000003' }) });
export const binding: Binding = Object.freeze({ ...preBinding, admission: Object.freeze({ ...prepared.admission, attemptId: 'synthetic-original-attempt' }) });
export const credentials = { email: 'learner@example.test', password: 'synthetic-password-never-real' };
export const admissionSecret = 'synthetic-admission-secret';
export const verificationSecret = 'synthetic-verification-secret';
export const access = { binding, audience: 'marketplace' as const, sessionId: 'synthetic-session', accessToken: 'synthetic-access-token-never-real', accessExpiresAt: now + 60_000, sessionExpiresAt: now + 120_000 };
export const authenticated: Extract<Grant, { kind: 'AUTHENTICATED' }> = { binding, kind: 'AUTHENTICATED', authenticatedContextId: 'synthetic-fresh-authenticated-context' };
export function request(path = '/login', body: unknown = credentials, suppliedOrigin = origin) {
  return new Request(origin + path, { method: 'POST', headers: { origin: suppliedOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
export function harness() {
  let record: { binding: PreAdmissionBinding; admission: AdmissionBinding | null; association: Binding | null; state: 'PENDING' | 'ACTIVE' | 'DISABLED'; reconciliation: boolean } | null = null;
  let selected: Selection | null = null;
  let fence = 1;
  const events: string[] = [];
  const calls = { login: 0, current: 0, cancel: 0, cancelAdmission: 0, activate: 0, reserve: 0, payload: 0, namespace: 0, component: 0, prepare: 0, reserveAdmission: 0, consume: 0, associate: 0, verificationGrant: 0 };
  let grant: Grant = { binding: preBinding, kind: 'ANONYMOUS' };
  const model = {
    reserveUncertain: false, prepareUncertain: false, associationUncertain: false,
    activationUncertain: false, disableUncertain: false, keyMissing: false,
    staleClaim: false, completionUncertain: false, denyRecovery: false,
    get record() { return record; }, recordState() { return record?.state; },
    get selection() { return selected; }, set selection(value: Selection | null) { selected = value; },
    get grant() { return grant; }, set grant(value: Grant) { grant = value; },
    supersedeClaim() { fence++; },
    fenceLocally() { if (record) { record.state = 'DISABLED'; selected = null; } },
    seed() { record = { binding: preBinding, admission: prepared, association: binding, state: 'ACTIVE', reconciliation: true }; selected = { ...access, authenticatedContextId: authenticated.authenticatedContextId }; grant = authenticated; },
  };
  const deps: Dependencies = {
    callerIssuer: binding.callerIssuer, serviceAudience: binding.serviceAudience, now: () => now,
    newAttemptComponent: () => { calls.component++; return prepared.admission.attemptComponent; },
    authority: {
      authorize: async () => grant, requireCsrf: async () => {},
      requirePayloadBinding: async () => { calls.payload++; },
      requireVerificationBinding: async () => { calls.verificationGrant++; events.push('verification-authority'); },
      requireHistoricalDisclosure: async () => {},
      requireRecovery: async (_claim, action) => { if (!['CANCEL_LOGIN', 'CANCEL_ADMISSION'].includes(action) || model.denyRecovery) throw Error('Denied'); },
      admissionRecovery: async (claim, localAction) => {
        if (model.denyRecovery) throw Error('Denied');
        return { claim, localAction, registration: cancellationRegistration,
          worker: { issuer: 'urn:synthetic:worker', subject: 'synthetic-worker', serviceAudience: 'urn:synthetic:recovery', grantIssuer: 'urn:synthetic:grant-issuer' },
          grantId: '00000000-0000-4000-8000-000000000004', grantVersion: 1 };
      },
    },
    store: {
      reserve: async b => {
        events.push('bff-reserve'); calls.reserve++;
        if (record) { if (!sameOperation(record.binding, b)) throw Error('Binding changed'); return record.state === 'DISABLED' ? 'FENCED' : 'DUPLICATE'; }
        record = { binding: b, admission: null, association: null, state: 'PENDING', reconciliation: true };
        if (model.reserveUncertain) throw Error('Lost commit acknowledgement');
        return 'RESERVED';
      },
      prepareAdmission: async b => {
        events.push('persist-admission'); calls.prepare++;
        if (!record || record.state !== 'PENDING' || !sameOperation(record.binding, b) || record.admission) return 'FENCED';
        record.admission = b;
        return model.prepareUncertain ? 'UNCERTAIN' : 'COMMITTED';
      },
      associateAttempt: async b => {
        events.push('persist-attempt'); calls.associate++;
        if (!record?.admission || record.state !== 'PENDING' || !sameAdmission(record.admission, b) || record.association) return 'FENCED';
        record.association = b;
        return model.associationUncertain ? 'UNCERTAIN' : 'COMMITTED';
      },
      activate: async (b, value) => {
        calls.activate++;
        if (model.keyMissing) throw Error('Key unavailable');
        if (!record?.association || record.state !== 'PENDING' || !sameBinding(b, record.association)) return 'FENCED';
        record.state = 'ACTIVE'; selected = { ...value, authenticatedContextId: authenticated.authenticatedContextId };
        return model.activationUncertain ? 'UNCERTAIN' : 'COMMITTED';
      },
      select: async g => selected && g.kind === 'AUTHENTICATED' && g.authenticatedContextId === selected.authenticatedContextId && record?.state === 'ACTIVE' ? selected : null,
      disable: async g => {
        if (g.kind !== 'AUTHENTICATED' || !record?.association || !sameBinding(g.binding, record.association)) throw Error('Unresolved');
        record.state = 'DISABLED'; record.reconciliation = true; selected = null;
        return model.disableUncertain ? 'UNCERTAIN' : 'COMMITTED';
      },
      claim: async b => ({ binding: b, jobId: 'synthetic-job', fence }),
      isCurrentClaim: async claim => !model.staleClaim && claim.fence === fence && !!record?.reconciliation,
      isDisabledForRecovery: async claim => record?.state === 'DISABLED' && sameOperation(claim.binding, record.binding) &&
        !!record.admission && 'admission' in claim.binding && sameAdmission(claim.binding, record.admission),
      complete: async claim => { if (model.completionUncertain) throw Error('Lost commit acknowledgement'); if (claim.fence !== fence || !record?.reconciliation || record.state !== 'DISABLED' || !sameOperation(claim.binding, record.binding)) return false; record.reconciliation = false; return true; },
    },
    auth: {
      namespace: async () => { events.push('auth-namespace'); calls.namespace++; return namespace; },
      reserveAdmission: async b => { events.push('auth-reserve'); calls.reserveAdmission++; return { binding: b, authorization: admissionSecret }; },
      consumeAdmission: async b => { events.push('auth-consume'); calls.consume++; return { status: 'ADMITTED', binding: { ...b, admission: { ...b.admission, attemptId: binding.admission.attemptId } }, verificationClaim: verificationSecret }; },
      login: async (b, claim) => { if (claim !== verificationSecret) throw Error('Wrong verification claim'); events.push('verify-and-issue'); calls.login++; return { ...access, binding: b }; },
      current: async () => { calls.current++; return { audience: 'marketplace', sessionId: access.sessionId, status: 'ACTIVE' }; },
      lookup: async () => ({ attemptId: binding.admission.attemptId, attemptState: 'COMMITTED', session: { sessionId: access.sessionId, validity: 'INVALID' } }),
      cancel: async b => { calls.cancel++; return { attemptId: b.admission.attemptId, status: 'AUTH_ATTEMPT_CANCELLED' }; },
      cancelAdmission: async b => { calls.cancelAdmission++; return { status: 'AUTH_ADMISSION_CANCELLED', callerIssuer: b.callerIssuer,
        audience: b.application, contextBinding: b.contextBinding, namespaceId: b.admission.namespaceId,
        epoch: b.admission.epoch, attemptComponent: b.admission.attemptComponent }; },
    },
  };
  return { model, calls, events, deps, api: new MarketplaceAuth(deps) };
}
