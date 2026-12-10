import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createListingSessionState } from './session-quarantine.ts';
import { deniedDependencies } from '../auth/denied.ts';
import { access, binding } from '../auth/test-model.ts';
import type { Claim } from '../auth/ports.ts';

const selection = { accountId: 'server-resolved-account', sessionId: access.sessionId, accessToken: access.accessToken,
  contextId: 'synthetic-authenticated', epoch: binding.bffEpoch, fence: binding.operationFence };
const budget = { signal: new AbortController().signal, remainingMs: () => 1000, assertCurrent() {} };
function fixture() {
  let reads = 0, current = 0, disabled = false, recovery: Claim | null = null, unavailable = false, selected = true, changed = false;
  const state = createListingSessionState({ deps: { ...deniedDependencies, now: () => 1,
    store: { ...deniedDependencies.store, async select() { reads++; return selected && !(changed && reads > 1) ? { ...access, authenticatedContextId: selection.contextId } : null; },
      async isDisabledForRecovery() { return disabled; } },
    auth: { ...deniedDependencies.auth, async current() { current++; if (unavailable) throw Error('Auth 503'); return { status: 'ACTIVE', audience: 'marketplace', sessionId: access.sessionId }; } } },
    async grantFor() { return { kind: 'AUTHENTICATED', binding, authenticatedContextId: selection.contextId }; }, async recoveryFor() { return recovery; } });
  return { run: () => state(selection, budget), current: () => current, pending() { unavailable = true; }, missing() { selected = false; }, race() { changed = true; },
    quarantine(value: boolean) { recovery = { jobId: 'persisted-recovery-job', fence: 1, binding }; disabled = value; } };
}
test('listing session guard reuses merged Auth and selection ports and rechecks selection after Auth IO', async () => {
  const f = fixture(); assert.equal(await f.run(), 'ACTIVE'); assert.equal(f.current(), 1);
  const race = fixture(); race.race(); assert.equal(await race.run(), 'RECOVERY_PENDING');
});
test('missing selection or unavailable Auth never becomes an active or newly authenticated listing session', async () => {
  const missing = fixture(); missing.missing(); assert.equal(await missing.run(), 'RECOVERY_PENDING'); assert.equal(missing.current(), 0);
  const failed = fixture(); failed.pending(); assert.equal(await failed.run(), 'RECOVERY_PENDING');
});
test('only confirmed original durable disabling is reported as quarantine; uncertain proof stays pending', async () => {
  const f = fixture(); f.quarantine(true); assert.equal(await f.run(), 'QUARANTINED'); assert.equal(f.current(), 0);
  const uncertain = fixture(); uncertain.quarantine(false); assert.equal(await uncertain.run(), 'RECOVERY_PENDING'); assert.equal(uncertain.current(), 0);
});
