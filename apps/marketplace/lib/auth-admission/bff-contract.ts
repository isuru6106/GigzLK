// Proposed browser wire v1. These constants mount NO route or accepting provider.
export const admissionEndpoints = Object.freeze({
  bootstrap: '/api/v1/auth/admission/context',
  cancel: '/api/v1/auth/admission/cancel',
  reconcile: '/api/v1/auth/admission/reconcile',
  replacement: '/api/v1/auth/admission/replacement',
});
export type AdmissionScope = string; // Server-generated, non-secret opaque UI selector, never authority.
export type AdmissionActionRequest = Readonly<{ scope: AdmissionScope }>;
export type AdmissionBootstrap = Readonly<{ code: 'ADMISSION_CONTEXT'; scope: AdmissionScope; previousScope: AdmissionScope | null; csrfToken: string }>;
export type AdmissionCompletion = Readonly<{
  code: 'ADMISSION_RECOVERY_COMPLETE'; scope: AdmissionScope;
  authCancellation: 'CONFIRMED'; bffDisabling: 'CONFIRMED'; bffRecovery: 'COMPLETE';
  replacement: 'NOT_AUTHORIZED';
}>;
export type AdmissionReplacementReady = Readonly<{
  code: 'REPLACEMENT_SIGN_IN_READY'; scope: AdmissionScope;
  authCancellation: 'CONFIRMED'; bffDisabling: 'CONFIRMED'; bffRecovery: 'COMPLETE';
  readinessId: string; expiresAt: string;
}>;
export type AdmissionReplacementRequest = Readonly<{ scope: AdmissionScope; readinessId: string }>;
export type AdmissionHandoff = Readonly<{ code: 'REPLACEMENT_CONTEXT'; scope: AdmissionScope; nextScope: AdmissionScope; quarantine: 'PENDING' }>;
export type AdmissionFailure = Readonly<{ code: 'SESSION_INVALID' | 'FORBIDDEN' | 'INVALID_REQUEST' | 'AUTH_UNAVAILABLE' }>;
export type AdmissionPending = Readonly<{ code: 'AUTH_UNAVAILABLE'; recovery: 'PENDING' }>;
const opaque = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
export function admissionActionRequest(value: unknown): AdmissionActionRequest {
  if (!exact(value, ['scope']) || !opaque(value.scope)) throw Error('Invalid admission request');
  return Object.freeze({ scope: value.scope });
}
// Call ONLY after same-origin, non-redirected, bounded strict-JSON/no-duplicate-key
// response validation. Schema validation cannot establish server-side authority.
export function admissionBrowserResult(value: unknown, scope: string, action: 'cancel' | 'reconcile', now: number): 'cancelled' | 'replacement-ready' | 'pending' {
  if (!opaque(scope) || !value || typeof value !== 'object') return 'pending';
  const body = value as Record<string, unknown>;
  if (body.scope !== scope || body.authCancellation !== 'CONFIRMED' || body.bffDisabling !== 'CONFIRMED' || body.bffRecovery !== 'COMPLETE') return 'pending';
  const common = ['code', 'scope', 'authCancellation', 'bffDisabling', 'bffRecovery'];
  if (exact(body, [...common, 'replacement']) && body.code === 'ADMISSION_RECOVERY_COMPLETE' && body.replacement === 'NOT_AUTHORIZED') return 'cancelled';
  if (action === 'reconcile' && exact(body, [...common, 'readinessId', 'expiresAt']) && body.code === 'REPLACEMENT_SIGN_IN_READY' && opaque(body.readinessId) &&
    typeof body.expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.expiresAt) &&
    Number.isFinite(now) && Date.parse(body.expiresAt) > now && new Date(body.expiresAt).toISOString() === body.expiresAt) return 'replacement-ready';
  return 'pending';
}
