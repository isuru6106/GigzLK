import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Pool, QueryConfig } from 'pg';
import { createListingCancellationStore } from './postgres-cancellation-intent.ts';
import { listingCancellation, type ListingTicket } from './cancel-listing.ts';

function fixture(fault = '', kind = 'revoked') {
  let revoked = false, allowance = 900, previous = '';
  const commands: string[] = [], limits: number[] = [], settings: number[][] = [];
  const command = listingCancellation({ accountId: randomUUID(), sessionId: randomUUID(), accessToken: 'server-only', contextId: 'scope', epoch: 'epoch', fence: 1 }, randomUUID(), 1);
  const deny = () => { if (kind === 'expired') allowance = 0; else revoked = true; };
  const client = { async query(input: string | (QueryConfig & { query_timeout?: number })) {
    const sql = typeof input === 'string' ? input : input.text; commands.push(sql);
    if (typeof input !== 'string') {
      limits.push(input.query_timeout!);
      if (sql.startsWith('SELECT set_config')) settings.push(input.values!.map(Number));
    }
    if (sql.startsWith('SELECT set_config')) {
      if ((fault === 'mutation' && previous.includes('SELECT command')) || (fault === 'commit' && previous.startsWith('INSERT'))) deny();
    } else previous = sql;
    if (fault === 'control-lock' && sql.includes('FROM bff_listing_cancel_control')) deny();
    if (fault === 'row-lock' && sql.includes('SELECT command')) deny();
    return { rows: [], command: sql };
  }, release() { commands.push('release'); } };
  const pool = { async connect() { commands.push('acquire'); return client; } } as unknown as Pool;
  const budget = { signal: new AbortController().signal, remainingMs: () => 11000, assertCurrent() {} };
  const ticket: ListingTicket = { assertCurrent() { if (revoked) throw Error('Revoked'); }, remainingMs: () => allowance,
    listingClosed() {}, confirmed() {}, uncertain() {} };
  return { commands, limits, settings, command, ticket, budget, client, pool, store: createListingCancellationStore(pool), allowance(value: number) { allowance = value; } };
}
for (const point of ['control-lock', 'row-lock', 'mutation', 'commit']) for (const kind of ['revoked', 'expired'])
  test(`intent SQL ${kind} ticket at ${point} denies before COMMIT and confirms only rollback`, async () => {
    const f = fixture(point, kind); await assert.rejects(f.store.prepare(f.command, f.budget, f.ticket));
    assert.ok(!f.commands.includes('COMMIT')); assert.ok(f.commands.includes('ROLLBACK'));
    if (point !== 'commit') assert.ok(!f.commands.some(sql => sql.startsWith('INSERT')));
  });
test('intent SQL client and server timeouts fit ticket permit-minus-margin, not the outer 11000ms budget', async () => {
  const f = fixture(); f.allowance(120);
  assert.equal(await f.store.prepare(f.command, f.budget, f.ticket), 'RESERVED');
  assert.ok(f.limits.length > 0); assert.ok(f.limits.every(n => n > 0 && n <= 120));
  assert.ok(f.settings.length > 0); assert.ok(f.settings.flat().every(n => n > 0 && n <= 120));
});
test('intent pool acquisition times out at permit-minus-margin and a late connection never submits BEGIN', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(); f.allowance(20); let connected!: (client: typeof f.client) => void;
  const pool = { connect: () => new Promise<typeof f.client>(resolve => { connected = resolve; }) } as unknown as Pool;
  const pending = assert.rejects(createListingCancellationStore(pool).prepare(f.command, f.budget, f.ticket));
  t.mock.timers.tick(20); await pending;
  connected(f.client); await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.commands, ['release']);
});
test('intent acquisition cannot borrow a later increase in owner budget', async () => {
  const f = fixture(); f.allowance(10);
  const pool = { async connect() { f.allowance(900); await new Promise(resolve => setTimeout(resolve, 15)); return f.client; } } as unknown as Pool;
  await assert.rejects(createListingCancellationStore(pool).prepare(f.command, f.budget, f.ticket));
  await new Promise(resolve => setTimeout(resolve, 10)); assert.deepEqual(f.commands, ['release']);
});
