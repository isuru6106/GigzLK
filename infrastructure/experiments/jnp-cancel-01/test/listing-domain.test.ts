import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { listingCancellation } from '../../../../apps/marketplace/server/jobs/cancel-listing.ts';
import { listingScopeHash } from '../../../../apps/marketplace/server/jobs/listing-receipts.ts';
import type { ListingTicketScope } from '../../../../apps/marketplace/server/jobs/listing-lifecycle.ts';
import { listingCodec } from '../src/domain/listing-journal.ts';
import { LocalListingTicketAuthority } from '../src/domain/listing-authority.ts';
function scope(): ListingTicketScope {
  const c = listingCancellation({ accountId: randomUUID(), sessionId: randomUUID(), accessToken: '', contextId: 'context', epoch: 'epoch', fence: 1 }, randomUUID(), 1);
  return { domain: 'MARKETPLACE_LISTING', action: 'CLOSE_LISTING', method: 'POST', resource: `/internal/v1/marketplace/jobs/${c.jobId}/close`, original: c };
}
test('listing codec accepts only exact listing scope and never Auth admission/grant shapes', () => {
  const s = scope(); assert.deepEqual(listingCodec.copy(s), s);
  for (const invalid of [{ ...s, domain: 'AUTH' }, { ...s, resource: '/internal/v1/auth/login/admissions/cancel' },
    { ...s, original: { ...s.original, binding: { admission: {}, action: 'CANCEL_LOGIN' } } }]) assert.throws(() => listingCodec.copy(invalid as ListingTicketScope));
});
test('listing local snapshots bind issuer/resource/operation and retain permit-minus-margin with revocation/default denial', () => {
  const s = scope(), ref = { ticketId: randomUUID(), operationKey: s.original.operationId, scopeHash: listingScopeHash(s.original) };
  let now = 0, valid = true; const clock = { bootId: 'boot', monotonicMs: () => now, wallMs: () => now };
  const snapshot = { issuer: 'fixture', worker: 'fixture', audience: 'JNP_LISTING' as const, action: 'CLOSE_LISTING' as const,
    domain: 'MARKETPLACE_LISTING' as const, environment: 'JNP-CANCEL-01', restoreEpoch: 'fixture', operationKey: ref.operationKey,
    scopeHash: ref.scopeHash, bootId: 'boot', monotonicDeadline: 1000, wallDeadline: 1000, settlementMarginMs: 100 };
  const authority = new LocalListingTicketAuthority(clock, snapshot, () => valid);
  assert.equal(authority.remainingMs(s, ref), 900); now = 200; assert.equal(authority.remainingMs(s, ref), 700);
  valid = false; assert.throws(() => authority.assertCurrent(s, ref));
  assert.throws(() => new LocalListingTicketAuthority(clock, snapshot).assertCurrent(s, ref));
  valid = true; assert.throws(() => authority.assertCurrent(scope(), ref)); now = 900; assert.throws(() => authority.assertCurrent(s, ref));
});
