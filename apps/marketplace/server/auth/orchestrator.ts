import 'server-only';
import type { Access, Binding, Claim, Credentials, Dependencies, Grant, Selection } from './ports.ts';

export type Result = Readonly<{ status: number; code: string }>;
const unavailable = (): Result => ({ status: 503, code: 'AUTH_UNAVAILABLE' });
const unconfirmed = (): Result => ({ status: 503, code: 'SIGN_IN_UNCONFIRMED' });
const pending = (): Result => ({ status: 202, code: 'BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING' });
export function sameBinding(a: Binding, b: Binding): boolean {
  return a.callerIssuer === b.callerIssuer && a.serviceAudience === b.serviceAudience &&
    a.application === b.application && a.contextBinding === b.contextBinding &&
    a.operationId === b.operationId && a.attemptId === b.attemptId &&
    a.epoch === b.epoch && a.generation === b.generation;
}

export class MarketplaceAuth {
  private readonly deps: Dependencies;
  constructor(deps: Dependencies) { this.deps = deps; }

  private checked(grant: Grant): Grant {
    const b = grant.binding;
    if (b.application !== 'MARKETPLACE' || b.callerIssuer !== this.deps.callerIssuer ||
      b.serviceAudience !== this.deps.serviceAudience || !b.serviceAudience ||
      ['MARKETPLACE', 'marketplace', 'admin', 'ADMIN'].includes(b.serviceAudience) ||
      !b.contextBinding || !b.operationId || !b.attemptId || !b.epoch ||
      !Number.isSafeInteger(b.generation) || b.generation < 0) throw new Error('Denied');
    // Snapshot adapter-owned metadata before asynchronous calls.
    return Object.freeze({ ...grant, binding: Object.freeze({ ...b }) });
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
      // Exactly one invocation: no automatic verification, issuance or
      // transport retry. The durable reservation already preserves recovery.
      const issued = await this.deps.auth.login(grant.binding, payload);
      if (issued === 'INVALID_CREDENTIALS') return { status: 401, code: 'INVALID_CREDENTIALS' };
      const access = Object.freeze({ ...issued, binding: Object.freeze({ ...issued.binding }) });
      if (!this.validAccess(grant.binding, access)) return unconfirmed();
      const committed = await this.deps.store.activate(grant.binding, access);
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
      const selected = Object.freeze({ ...value, binding: Object.freeze({ ...value.binding }) });
      const current = await this.deps.auth.current(grant.binding, selected.accessToken);
      if (current.status !== 'ACTIVE' || current.audience !== 'marketplace' || current.sessionId !== selected.sessionId)
        return { status: 401, code: 'SESSION_UNAVAILABLE' };
      // Do not return success if local logout/fencing happened during Auth IO.
      const latest = await this.deps.store.select(grant);
      if (!this.validSelection(grant, latest) || latest.sessionId !== selected.sessionId ||
        latest.accessToken !== selected.accessToken) return { status: 401, code: 'SESSION_UNAVAILABLE' };
      return { status: 200, code: 'AUTHENTICATED' };
    } catch { return unavailable(); }
  }

  // Internal metadata inspection only; not the browser current-session route.
  // Its result never authorizes replacement, including INVALID/missing states.
  async history(request: Request) {
    const grant = this.checked(await this.deps.authority.authorize(request, 'HISTORY'));
    const outcome = await this.deps.auth.lookup(grant.binding);
    if (outcome.attemptId !== grant.binding.attemptId) throw new Error('Unresolved');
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
      if (!claim || !sameBinding(claim.binding, grant.binding)) return pending();
      return await this.reconcile(claim) ? { status: 200, code: 'LOGOUT_COMPLETE' } : pending();
    } catch {
      return disabled ? pending() : disablingAttempted ? { status: 503, code: 'LOGOUT_UNCONFIRMED' } : unavailable();
    }
  }

  async reconcile(claim: Claim): Promise<boolean> {
    try {
      claim = Object.freeze({ ...claim, binding: Object.freeze({ ...claim.binding }) });
      this.checked({ kind: 'RECOVERY', binding: claim.binding });
      if (!Number.isSafeInteger(claim.fence) || claim.fence < 0 || !claim.jobId) return false;
      await this.deps.authority.requireRecovery(claim);
      if (!await this.deps.store.isCurrentClaim(claim)) return false;
      const cancelled = await this.deps.auth.cancel(claim.binding);
      if (cancelled.attemptId !== claim.binding.attemptId || cancelled.status !== 'AUTH_ATTEMPT_CANCELLED') return false;
      return await this.deps.store.complete(claim);
    } catch { return false; }
  }
}
