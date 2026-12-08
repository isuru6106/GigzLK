// Synthetic, server-owned registry configuration. Never derive these expectations
// from the claim/grant being checked. No keys or production registration.
export const SYNTHETIC_AUDIENCE_POLICY = Object.freeze({
  bff: Object.freeze({ expectedAudience: 'urn:test:bff-service',
    registrations: Object.freeze([Object.freeze({ callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:bff-service' })]) }),
  recoveryWorker: Object.freeze({ expectedAudience: 'urn:test:recovery', registrations: Object.freeze([Object.freeze({
    issuer: 'urn:test:worker', subject: 'worker1', audience: 'urn:test:recovery', grantIssuer: 'urn:test:grant-owner',
    method: 'POST', path: '/internal/v1/auth/login/admissions/cancel', action: 'CANCEL_LOGIN',
    scope: 'EXACT_ADMISSION', delegation: 'INDEPENDENT_WORKER',
  })]) }),
});
