import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createAwaitableListingLifecycle, type ListingJournal, type ListingJournalReference } from './listing-lifecycle.ts';
import { listingCancellation } from './cancel-listing.ts';
import { listingReceipt, listingScopeHash, writeListingIntentReceipt } from './listing-receipts.ts';
const budget = { signal: new AbortController().signal, assertCurrent() {}, remainingMs: () => 900 };
const command = () => listingCancellation({ accountId: randomUUID(), sessionId: randomUUID(), accessToken: '', contextId: 'original', epoch: 'original', fence: 1 }, randomUUID(), 1);
test('awaitable listing journal entry, non-terminal close and settlement preserve exact listing-only scope', async () => {
  const c = command(), events: string[] = []; let release!: () => void, entered = false;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const journal: ListingJournal = { async enter(ref, scope) {
    events.push('enter'); assert.ok(Object.isFrozen(scope.original)); assert.equal(scope.original.operationId, c.operationId);
    assert.equal(scope.domain, 'MARKETPLACE_LISTING'); assert.equal(scope.action, 'CLOSE_LISTING');
    assert.equal(ref.scopeHash, listingScopeHash(c)); await wait; entered = true;
  }, async recordListingClosed() { events.push('close'); await Promise.resolve(); events.push('closed'); },
  async settle() { events.push('settle'); await Promise.resolve(); events.push('settled'); }, async uncertain() { events.push('uncertain'); } };
  const enter = createAwaitableListingLifecycle(journal, { assertCurrent() {}, remainingMs: () => 500 });
  const pending = enter(c, budget); assert.equal(entered, false); release(); const ticket = await pending;
  assert.equal(ticket.remainingMs(), 500); assert.equal(ticket.intentReceipt?.operationKey, c.operationId);
  await ticket.listingClosed(); assert.ok(!events.includes('settle')); await ticket.confirmed('WRITE_CONFIRMED');
  assert.deepEqual(events, ['enter', 'close', 'closed', 'settle', 'settled']);
});
test('lost async entry ACK retains the preallocated reference for uncertainty, never creates a second ticket', async () => {
  let original: ListingJournalReference | undefined, pending: ListingJournalReference | undefined;
  const journal: ListingJournal = { async enter(ref) { original = ref; throw Error('Lost ACK'); }, async recordListingClosed() {}, async settle() {}, async uncertain(ref) { pending = ref; } };
  await assert.rejects(createAwaitableListingLifecycle(journal, { assertCurrent() {}, remainingMs: () => 500 })(command(), budget));
  assert.equal(original, pending); assert.ok(Object.isFrozen(pending));
});
test('local listing checks reject asynchronous authority instead of waiting under business locks', async () => {
  let entered = false;
  const journal: ListingJournal = { async enter() { entered = true; }, async recordListingClosed() {}, async settle() {}, async uncertain() {} };
  await assert.rejects(createAwaitableListingLifecycle(journal, { async assertCurrent() {}, remainingMs: () => 500 })(command(), budget));
  assert.equal(entered, false);
});
test('receipt identity rejects Auth namespaces, changed historical scopes and stage substitution', () => {
  const c = command(), receipt = { domain: 'MARKETPLACE_LISTING' as const, stage: 'BFF_INTENT_COMPLETE' as const, ticketId: randomUUID(), operationKey: c.operationId, scopeHash: listingScopeHash(c), evidenceId: 'confirmed' };
  assert.ok(Object.isFrozen(listingReceipt(receipt, c, 'BFF_INTENT_COMPLETE')));
  for (const altered of [{ ...receipt, domain: 'AUTH_ADMISSION' }, { ...receipt, scopeHash: 'x' }, { ...receipt, extra: true }])
    assert.throws(() => listingReceipt(altered as typeof receipt, c, 'BFF_INTENT_COMPLETE'));
  assert.throws(() => listingReceipt(receipt, c, 'MARKETPLACE_CLOSE'));
});
test('atomic receipt writer awaits the supplied transaction and rejects an immutable receipt conflict', async () => {
  const c = command(), receipt = { domain: 'MARKETPLACE_LISTING' as const, stage: 'BFF_INTENT_COMPLETE' as const, ticketId: randomUUID(), operationKey: c.operationId, scopeHash: listingScopeHash(c), evidenceId: 'known' };
  const events: string[] = [];
  await assert.rejects(writeListingIntentReceipt(async sql => { events.push(sql); return { command: 'SELECT', rowCount: 1, oid: 0, fields: [], rows: [] }; }, receipt));
  assert.equal(events.length, 2); assert.ok(events[0].includes('ON CONFLICT(ticket_id) DO NOTHING')); assert.ok(events[1].startsWith('SELECT'));
});
