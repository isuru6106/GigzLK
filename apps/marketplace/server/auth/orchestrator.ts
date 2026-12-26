import {profileFacts,type MarketplaceProfileFacts} from '../../../../packages/bff/marketplace-profile-facts.ts';
import 'server-only';
import { snapshotAdmissionRecovery } from './admission-recovery.ts';
import type { Access, AdmissionBinding, AdmissionCancellation, Binding, Claim, Credentials, Dependencies, Grant, PreAdmissionBinding, Selection } from './ports.ts';

export type Result = Readonly<{ status: number; code: string; profileFacts?: MarketplaceProfileFacts }>;
const unavailable = (): Result => ({ status: 503, code: 'AUTH_UNAVAILABLE' });
const unconfirmed = (): Result => ({ status: 503, code: 'SIGN_IN_UNCONFIRMED' });
const pending = (): Result => ({ status: 202, code: 'BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING' });
export function sameOperation(a: PreAdmissionBinding, b: PreAdmissionBinding): boolean {
  return a.callerIssuer === b.callerIssuer && a.serviceAudience === b.serviceAudience &&
    a.application === b.application && a.contextBinding === b.contextBinding &&
    a.operationId === b.operationId && a.bffEpoch === b.bffEpoch &&
    a.selectionGeneration === b.selectionGeneration && a.operationFence === b.operationFence;
}
export function sameAdmission(a: AdmissionBinding, b: AdmissionBinding): boolean {
  return sameOperation(a, b) && a.admission.namespaceId === b.admission.namespaceId &&
    a.admission.epoch === b.admission.epoch && a.admission.attemptComponent === b.admission.attemptComponent;
}
export function sameBinding(a: Binding, b: Binding): boolean {
  return sameAdmission(a, b) && a.admission.attemptId === b.admission.attemptId;
}
function snapshotOperation(b: PreAdmissionBinding): PreAdmissionBinding {
  return Object.freeze({ callerIssuer: b.callerIssuer, serviceAudience: b.serviceAudience,
    application: b.application, contextBinding: b.contextBinding, operationId: b.operationId,
    bffEpoch: b.bffEpoch, selectionGeneration: b.selectionGeneration, operationFence: b.operationFence });
}
function associated(b: Claim['binding']): b is Binding {
  return 'admission' in b && 'attemptId' in b.admission && typeof b.admission.attemptId === 'string' && !!b.admission.attemptId;
}
function preparedAdmission(b: Claim['binding']): b is AdmissionBinding {
  return 'admission' in b && !!b.admission &&
    [b.admission.namespaceId, b.admission.epoch, b.admission.attemptComponent]
      .every(value => typeof value === 'string' && value.length > 0 && value.length <= 255 && value.trim() === value);
}
function snapshotAdmission(b: AdmissionBinding): AdmissionBinding {
  return Object.freeze({ ...snapshotOperation(b), admission: Object.freeze({
    namespaceId: b.admission.namespaceId, epoch: b.admission.epoch, attemptComponent: b.admission.attemptComponent }) });
}
function confirmedAdmission(binding: AdmissionBinding, result: AdmissionCancellation): boolean {
  const keys = ['status', 'callerIssuer', 'audience', 'contextBinding', 'namespaceId', 'epoch', 'attemptComponent'];
  return !!result && Object.keys(result).length === keys.length &&
    keys.every(key => Object.hasOwn(result, key)) && result.status === 'AUTH_ADMISSION_CANCELLED' &&
    result.callerIssuer === binding.callerIssuer && result.audience === binding.application &&
    result.contextBinding === binding.contextBinding && result.namespaceId === binding.admission.namespaceId &&
    result.epoch === binding.admission.epoch && result.attemptComponent === binding.admission.attemptComponent;
}
function snapshotBinding(b: Binding): Binding {
  return Object.freeze({ ...snapshotOperation(b), admission: Object.freeze({
    namespaceId: b.admission.namespaceId, epoch: b.admission.epoch,
    attemptComponent: b.admission.attemptComponent, attemptId: b.admission.attemptId }) });
}

export class MarketplaceAuth {
  private readonly deps: Dependencies;
  constructor(deps: Dependencies) { this.deps = deps; }

  private checkedOperation(b: PreAdmissionBinding): void {
    if (b.application !== 'MARKETPLACE' || b.callerIssuer !== this.deps.callerIssuer ||
      b.serviceAudience !== this.deps.serviceAudience || !b.serviceAudience ||
      ['MARKETPLACE', 'marketplace', 'admin', 'ADMIN'].includes(b.serviceAudience) ||
      !b.contextBinding || !b.operationId || !b.bffEpoch ||
      !Number.isSafeInteger(b.selectionGeneration) || b.selectionGeneration < 0 ||
      !Number.isSafeInteger(b.operationFence) || b.operationFence < 0) throw new Error('Denied');
  }

  private checked(grant: Grant): Grant {
    const b = grant.binding;
    this.checkedOperation(b);
    if (grant.kind === 'ANONYMOUS') {
      if ('admission' in b) throw new Error('Pre-admission required');
      return Object.freeze({ kind: 'ANONYMOUS', binding: snapshotOperation(b) });
    }
    const admitted = grant.binding;
    if (!associated(admitted) || !admitted.admission.namespaceId || !admitted.admission.epoch || !admitted.admission.attemptComponent)
      throw new Error('Denied');
    return grant.kind === 'AUTHENTICATED'
      ? Object.freeze({ kind: 'AUTHENTICATED', binding: snapshotBinding(admitted), authenticatedContextId: grant.authenticatedContextId })
      : Object.freeze({ kind: 'RECOVERY', binding: snapshotBinding(admitted) });
  }

  private validAccess(binding: Binding, access: Access): boolean {
    return sameBinding(binding, access.binding) && access.audience === 'marketplace' &&
      !!access.sessionId && typeof access.accessToken === 'string' && !!access.accessToken &&
      Number.isSafeInteger(access.accessExpiresAt) && Number.isSafeInteger(access.sessionExpiresAt) &&
      access.accessExpiresAt > this.deps.now() && access.sessionExpiresAt >= access.accessExpiresAt;
  }

  async login(request: Request, credentials: Credentials | (() => Promise<Credentials | null>)): Promise<Result> {
    let reservationAttempted = false;
    try {
      const grant = this.checked(await this.deps.authority.authorize(request, 'LOGIN'));
      if (grant.kind !== 'ANONYMOUS') return unavailable();
      await this.deps.authority.requireCsrf(request, 'LOGIN', grant);
      const input = typeof credentials === 'function' ? await credentials() : credentials;
      if (!input) return { status: 400, code: 'INVALID_REQUEST' };
      const payload = Object.freeze({ email: input.email, password: input.password });
      await this.deps.authority.requirePayloadBinding(grant, payload);
      reservationAttempted = true;
      const reservation = await this.deps.store.reserve(grant.binding);
      if (reservation !== 'RESERVED') return { status: 409, code: 'SIGN_IN_RECOVERY_REQUIRED' };
      // Proposed sequence: every state-changing handoff is preceded by durable
      // original references. Any uncertainty stops this invocation, without a
      // new component, consumption retry, secret replay or password dispatch.
      const namespace = await this.deps.auth.namespace(grant.binding);
      if (!namespace.namespaceId || !namespace.epoch) return unconfirmed();
      const component = this.deps.newAttemptComponent();
      if (!component) return unconfirmed();
      const prepared: AdmissionBinding = Object.freeze({ ...grant.binding,
        admission: Object.freeze({ namespaceId: namespace.namespaceId, epoch: namespace.epoch, attemptComponent: component }) });
      if (await this.deps.store.prepareAdmission(prepared) !== 'COMMITTED') return unconfirmed();
      const authorization = await this.deps.auth.reserveAdmission(prepared);
      if (!sameAdmission(prepared, authorization.binding) || !authorization.authorization) return unconfirmed();
      const consumed = await this.deps.auth.consumeAdmission(prepared, authorization.authorization);
      if (!sameAdmission(prepared, consumed.binding) || !associated(consumed.binding)) return unconfirmed();
      const admitted = snapshotBinding(consumed.binding);
      const verificationClaim = consumed.status === 'ADMITTED' ? consumed.verificationClaim : null;
      if (await this.deps.store.associateAttempt(admitted) !== 'COMMITTED') return unconfirmed();
      if (!verificationClaim) return unconfirmed();
      await this.deps.authority.requireVerificationBinding(admitted, payload);
      const issued = await this.deps.auth.login(admitted, verificationClaim, payload);
      if (issued === 'INVALID_CREDENTIALS') return { status: 401, code: 'INVALID_CREDENTIALS' };
      const access: Access = Object.freeze({ binding: snapshotBinding(issued.binding),
        audience: issued.audience, sessionId: issued.sessionId, accessToken: issued.accessToken,
        accessExpiresAt: issued.accessExpiresAt, sessionExpiresAt: issued.sessionExpiresAt });
      if (!this.validAccess(admitted, access)) return unconfirmed();
      const committed = await this.deps.store.activate(admitted, access);
      if (committed !== 'COMMITTED') return unconfirmed();
      // Custody is not browser delivery. This candidate deliberately has NO
      // cookie writer or login-success response, even with accepting test ports.
      return { status: 503, code: 'AUTH_DELIVERY_NOT_ENABLED' };
    } catch {
      // Reservation commit could itself be uncertain. Never infer rollback,
      // create a replacement or dispatch from this failure.
      return reservationAttempted ? unconfirmed() : unavailable();
    }
  }

  private validSelection(grant: Grant, selection: Selection | null): selection is Selection {
    return !!selection && grant.kind === 'AUTHENTICATED' && !!grant.authenticatedContextId &&
      grant.authenticatedContextId === selection.authenticatedContextId &&
      this.validAccess(grant.binding, selection);
  }

  async session(request: Request): Promise<Result> {
    try {
      const grant = this.checked(await this.deps.authority.authorize(request, 'SESSION'));
      if (grant.kind !== 'AUTHENTICATED' || !grant.authenticatedContextId) return unavailable();
      const value = await this.deps.store.select(grant);
      if (!this.validSelection(grant, value)) return { status: 401, code: 'SESSION_UNAVAILABLE' };
      const selected = Object.freeze({ ...value, binding: snapshotBinding(value.binding) });
      const current = await this.deps.auth.current(grant.binding, selected.accessToken);
      if (current.status !== 'ACTIVE' || current.audience !== 'marketplace' || current.sessionId !== selected.sessionId)
        return { status: 401, code: 'SESSION_UNAVAILABLE' };
      let facts:MarketplaceProfileFacts|undefined;
      if(this.deps.profileFacts){
        if(typeof current.accountId!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(current.accountId))return unavailable();
        const initial:unknown=this.deps.profileFacts.assertCurrent();if(initial!==undefined){if(typeof (initial as {then?:unknown})?.then==='function')void Promise.resolve(initial).catch(()=>{});return unavailable();}
        const accountId=current.accountId;
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),1500);
        try{const work=this.deps.profileFacts.read(accountId,controller.signal);facts=profileFacts(await new Promise<MarketplaceProfileFacts>((resolve,reject)=>{const stop=()=>reject(Error('Unavailable'));work.then(v=>{controller.signal.removeEventListener('abort',stop);resolve(v);},()=>{controller.signal.removeEventListener('abort',stop);stop();});controller.signal.addEventListener('abort',stop,{once:true});}));}
        finally{clearTimeout(timer);controller.abort();}
        const checked=await this.deps.auth.current(grant.binding,selected.accessToken);
        if(checked.status!=='ACTIVE'||checked.audience!=='marketplace'||checked.sessionId!==selected.sessionId||checked.accountId!==accountId)return {status:401,code:'SESSION_UNAVAILABLE'};
      }
      // Do not return success if local logout/fencing happened during Auth IO.
      const latest = await this.deps.store.select(grant);
      if (!this.validSelection(grant, latest) || latest.sessionId !== selected.sessionId ||
        latest.accessToken !== selected.accessToken) return { status: 401, code: 'SESSION_UNAVAILABLE' };
      if(facts){const result:unknown=this.deps.profileFacts!.assertCurrent();if(result!==undefined){if(typeof (result as {then?:unknown})?.then==='function')void Promise.resolve(result).catch(()=>{});return unavailable();}}
      return { status: 200, code: 'AUTHENTICATED',...(facts?{profileFacts:facts}:{}) };
    } catch { return unavailable(); }
  }

  // Internal metadata inspection only; not the browser current-session route.
  // Its result never authorizes replacement, including INVALID/missing states.
  async history(request: Request) {
    const grant = this.checked(await this.deps.authority.authorize(request, 'HISTORY'));
    if (grant.kind === 'ANONYMOUS') throw new Error('Historical authority required');
    await this.deps.authority.requireHistoricalDisclosure(grant);
    const outcome = await this.deps.auth.lookup(grant.binding);
    if (outcome.attemptId !== grant.binding.admission.attemptId) throw new Error('Unresolved');
    return { attemptState: outcome.attemptState, currentValidity: outcome.session?.validity ?? null };
  }

  async logout(request: Request): Promise<Result> {
    let disabled = false;
    let disablingAttempted = false;
    try {
      const grant = this.checked(await this.deps.authority.authorize(request, 'LOGOUT'));
      if (grant.kind !== 'AUTHENTICATED' || !grant.authenticatedContextId) return unavailable();
      await this.deps.authority.requireCsrf(request, 'LOGOUT', grant);
      if (request.body) {
        const reader = request.body.getReader();
        try {
          const first = await reader.read();
          if (!first.done) { await reader.cancel(); return { status: 400, code: 'INVALID_REQUEST' }; }
        } finally { reader.releaseLock(); }
      }
      disablingAttempted = true;
      const result = await this.deps.store.disable(grant);
      if (result !== 'COMMITTED') return { status: 503, code: 'LOGOUT_UNCONFIRMED' };
      disabled = true;
      const claim = await this.deps.store.claim(grant.binding);
      if (!claim || !associated(claim.binding) || !sameBinding(claim.binding, grant.binding)) return pending();
      return await this.reconcile(claim) ? { status: 200, code: 'LOGOUT_COMPLETE' } : pending();
    } catch {
      return disabled ? pending() : disablingAttempted ? { status: 503, code: 'LOGOUT_UNCONFIRMED' } : unavailable();
    }
  }

  async reconcile(claim: Claim): Promise<boolean> {
    try {
      const original = claim.binding;
      // Missing persisted namespace/component cannot authorize a guessed scope.
      if (!preparedAdmission(original)) return false;
      const binding = associated(original) ? snapshotBinding(original) : snapshotAdmission(original);
      claim = Object.freeze({ jobId: claim.jobId, fence: claim.fence, binding });
      this.checkedOperation(binding);
      if (!Number.isSafeInteger(claim.fence) || claim.fence < 0 || !claim.jobId) return false;
      await this.deps.authority.requireRecovery(claim, associated(binding) ? 'CANCEL_LOGIN' : 'CANCEL_ADMISSION');
      const invocation = associated(binding) ? undefined : snapshotAdmissionRecovery(claim,
        await this.deps.authority.admissionRecovery(claim, 'CANCEL_ADMISSION'));
      if (!await this.deps.store.isCurrentClaim(claim)) return false;
      if (!await this.deps.store.isDisabledForRecovery(claim)) return false;
      let admissionConfirmation: AdmissionCancellation | undefined;
      if (associated(binding)) {
        const cancelled = await this.deps.auth.cancel(binding);
        if (cancelled.attemptId !== binding.admission.attemptId || cancelled.status !== 'AUTH_ATTEMPT_CANCELLED') return false;
      } else {
        // Auth confirmation is separate from BFF fencing, conditional durable
        // completion and browser delivery. No grant enters persisted state.
        const result = await this.deps.auth.cancelAdmission(binding, invocation);
        if (result.status === 'RECOVERY_PENDING' || !confirmedAdmission(binding, result)) return false;
        admissionConfirmation = result;
      }
      return await this.deps.store.complete(claim, admissionConfirmation);
    } catch { return false; }
  }
}
