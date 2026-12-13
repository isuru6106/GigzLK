import { ServiceUnavailableException } from '@nestjs/common';

// Profile selection supplies no identity, registration or action permission.
export function runtimeBoundary(env: NodeJS.ProcessEnv = process.env) {
  const profile = env.LEARNING_RUNTIME_PROFILE ?? 'DISABLED';
  if (!['DISABLED', 'REVIEWED_NON_PRODUCTION'].includes(profile) ||
      (profile === 'REVIEWED_NON_PRODUCTION' &&
       (process.env.NODE_ENV === 'production' || !['test', 'development'].includes(env.NODE_ENV ?? ''))))
    throw new Error('Invalid reviewed Learning profile');
  return Object.freeze({ profile, acceptingAuthorityInstalled: false as const });
}
export function localCheck(check: () => unknown): void {
  const value = check();
  if (value !== undefined) {
    if (typeof (value as { then?: unknown })?.then === 'function') void Promise.resolve(value).catch(() => {});
    throw new ServiceUnavailableException('Local authority unavailable');
  }
}
export function reviewedGate(env: NodeJS.ProcessEnv, check: () => void) {
  const settings = Object.freeze({ ...env });
  if (runtimeBoundary(settings).profile !== 'REVIEWED_NON_PRODUCTION' || typeof check !== 'function')
    throw new Error('Explicit reviewed composition required');
  return () => { runtimeBoundary(settings); localCheck(check); };
}
