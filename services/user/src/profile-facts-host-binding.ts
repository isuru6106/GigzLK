import { ForbiddenException, HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { UserServiceAuthority, type TrustedMarketplaceService } from './user-service-authority';
import type { UserRuntimeComposition } from './runtime';

// Server-only host contract, NOT a new wire proof or a browser header. The host
// resolves the original, independently authorized assertion/custody association
// and validates its access credential with native Auth. No request account/role
// can establish this evidence. Capture one immutable association per invocation.
export type ProfileFactsSession = Readonly<{
  accountId: string;
  sessionId: string;
  audience: 'MARKETPLACE';
  requireCurrent(signal: AbortSignal): Promise<void>;
}>;
export type ProfileFactsHostPorts = Readonly<{
  // Synchronous current registration/key/disclosure/restore authority. Missing
  // or stale authority must deny; a restored application DB cannot approve itself.
  assertCurrent(): void;
  resolveSession(request: IncomingMessage, signal: AbortSignal): Promise<ProfileFactsSession>;
}>;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const unavailable = () => new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
const denied = () => new ForbiddenException({ code: 'PROFILE_FACTS_DENIED' });

export function createUserProfileFactsHostBinding(
  env: NodeJS.ProcessEnv, registration: TrustedMarketplaceService,
  ports: ProfileFactsHostPorts,
  limits: Readonly<{ timeoutMs: number; maxInFlight: number }> = { timeoutMs: 1500, maxInFlight: 4 },
): UserRuntimeComposition {
  if (process.env.NODE_ENV === 'production' || !['test', 'development'].includes(env.NODE_ENV ?? '') ||
      env.CORE_SPINE_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION' ||
      typeof ports?.assertCurrent !== 'function' || typeof ports?.resolveSession !== 'function' ||
      !Number.isSafeInteger(limits.timeoutMs) || limits.timeoutMs < 1 || limits.timeoutMs > 1500 ||
      !Number.isSafeInteger(limits.maxInFlight) || limits.maxInFlight < 1 || limits.maxInFlight > 4) {
    throw unavailable();
  }
  const trust = Object.freeze({ ...registration, keys: new Map(registration.keys) });
  const check = ports.assertCurrent.bind(ports), resolve = ports.resolveSession.bind(ports);
  const timeoutMs = limits.timeoutMs, maxInFlight = limits.maxInFlight;
  let inFlight = 0;
  const current = () => {
    try {
      if (process.env.NODE_ENV === 'production') throw unavailable();
      const result: unknown = check();
      if (result !== undefined) {
        if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {});
        throw unavailable();
      }
    } catch { throw unavailable(); }
  };
  current();
  return Object.freeze({ assertCurrent: current, create(pool) {
    // Reuse the existing signature, exact audience/route, durable replay and
    // timing checks. This composition grants no user profile read/write routes.
    const service = new UserServiceAuthority(pool, trust, async () => { throw denied(); });
    return {
      authenticate: service.authenticate.bind(service),
      async requireEligibilityRead(request) {
        current(); await service.requireEligibilityRead(request); current();
      },
      async withEligibilityAccount<T>(request: IncomingMessage, accountId: string, read: () => Promise<T>): Promise<T> {
        current();
        if (inFlight >= maxInFlight) throw unavailable();
        inFlight++;
        const controller = new AbortController(), signal = controller.signal;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const work = (async () => {
          const resolved = await resolve(request, signal);
          signal.throwIfAborted(); current();
          if (!resolved || !uuid.test(resolved.accountId) || !uuid.test(resolved.sessionId) ||
              resolved.audience !== 'MARKETPLACE' || typeof resolved.requireCurrent !== 'function') throw unavailable();
          const evidence = Object.freeze({ accountId: resolved.accountId, sessionId: resolved.sessionId,
            audience: resolved.audience, requireCurrent: resolved.requireCurrent.bind(resolved) });
          if (accountId !== evidence.accountId) throw denied();
          if (await evidence.requireCurrent(signal) !== undefined) throw unavailable();
          signal.throwIfAborted(); current();
          const result = await read();
          signal.throwIfAborted(); current();
          if (await evidence.requireCurrent(signal) !== undefined) throw unavailable();
          signal.throwIfAborted(); current();
          return result;
        })();
        // Capacity belongs to underlying work, including a dependency ignoring
        // abort. Caller timeout cannot admit a replacement while it still runs.
        void work.then(() => { inFlight--; }, () => { inFlight--; });
        try {
          return await new Promise<T>((accept, reject) => {
            const stop = () => reject(unavailable());
            work.then(value => { signal.removeEventListener('abort', stop); accept(value); }, error => {
              signal.removeEventListener('abort', stop);
              // Preserve only the denial classification, never a provider's
              // arbitrary error body, account identifiers or operational detail.
              reject(error instanceof HttpException && error.getStatus() === 401
                ? new UnauthorizedException({ code: 'SESSION_INVALID' })
                : error instanceof HttpException && error.getStatus() === 403 ? denied() : unavailable());
            });
            if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
          });
        } finally { clearTimeout(timer); controller.abort(); }
      },
    };
  } });
}
