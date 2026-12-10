import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admissionActionRequest, admissionBrowserResult, admissionEndpoints } from '../../lib/auth-admission/bff-contract.ts';
const scope = 'a'.repeat(32), now = Date.now();
const complete = { code: 'ADMISSION_RECOVERY_COMPLETE', scope, authCancellation: 'CONFIRMED', bffDisabling: 'CONFIRMED', bffRecovery: 'COMPLETE', replacement: 'NOT_AUTHORIZED' };
test('browser admission schema proves both domains and never accepts listing or bare Auth confirmation', () => {
  assert.equal(admissionBrowserResult(complete, scope, 'cancel', now), 'cancelled');
  for (const body of [{}, { code: 'JOB_CLOSED' }, { status: 'AUTH_ADMISSION_CANCELLED' }, { ...complete, scope: 'b'.repeat(32) }, { ...complete, extra: true }])
    assert.equal(admissionBrowserResult(body, scope, 'reconcile', now), 'pending');
  for (const key of Object.keys(complete)) { const body: Record<string, unknown> = { ...complete }; delete body[key]; assert.equal(admissionBrowserResult(body, scope, 'cancel', now), 'pending'); }
  assert.ok(Object.values(admissionEndpoints).every(path => !path.includes('/jobs/')));
});
test('replacement readiness is separate, reconciliation-only, current and never a cancellation result', () => {
  const { replacement: _replacement, ...proof } = complete; void _replacement;
  const ready = { ...proof, code: 'REPLACEMENT_SIGN_IN_READY', readinessId: 'r'.repeat(32), expiresAt: new Date(now + 1000).toISOString() };
  assert.equal(admissionBrowserResult(ready, scope, 'reconcile', now), 'replacement-ready');
  assert.equal(admissionBrowserResult(ready, scope, 'cancel', now), 'pending');
  assert.equal(admissionBrowserResult(ready, scope, 'reconcile', now + 1000), 'pending');
  assert.equal(admissionBrowserResult({ ...ready, readinessId: '' }, scope, 'reconcile', now), 'pending');
});
test('browser selectors are exact immutable non-authority snapshots without internal references', () => {
  const input = { scope }, parsed = admissionActionRequest(input); input.scope = 'b'.repeat(32);
  assert.equal(parsed.scope, scope); assert.ok(Object.isFrozen(parsed));
  for (const input of [{ scope, operationId: 'internal' }, { scope, namespaceId: 'auth' }, { scope: '' }, null]) assert.throws(() => admissionActionRequest(input));
});
