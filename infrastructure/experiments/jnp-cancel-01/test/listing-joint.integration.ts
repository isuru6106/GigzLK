import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { Pool } from 'pg';
import { createListingCancellationHandler, listingCancellation } from '../../../../apps/marketplace/server/jobs/cancel-listing.ts';
import { createAwaitableListingLifecycle, type ListingJournalReference, type ListingTicketScope } from '../../../../apps/marketplace/server/jobs/listing-lifecycle.ts';
import { createListingCancellationStore } from '../../../../apps/marketplace/server/jobs/postgres-cancellation-intent.ts';
import { listingScopeHash } from '../../../../apps/marketplace/server/jobs/listing-receipts.ts';
import { PostgresFenceStore, type Evidence, type IndependentAuthority } from '../src/domain/postgres-fence.ts';
import { PostgresListingJournal, listingCodec } from '../src/domain/listing-journal.ts';
import { LocalListingTicketAuthority } from '../src/domain/listing-authority.ts';
import { PostgresMarketplaceListingReceiptWriter } from '../src/domain/listing-receipt-writer.ts';
import { ListingReceiptVerifier } from '../src/domain/listing-receipt-lookup.ts';
import { ReconciliationWorker } from '../src/domain/reconciliation.ts';
import { SystemClock } from '../src/domain/clock.ts';
import { prepareOwnedJointAttachment, OWNED_JOINT_PROFILE } from '../src/domain/attachment-readiness.ts';
const c = JSON.parse(process.env.JNP_DISPOSABLE_CONFIG ?? 'null');
if (!c?.persistence || !/^[a-f0-9]{16}$/.test(c.nonce) || c.persistence.marketplace.database !== 'jnp_marketplace_' + c.nonce) throw Error('Owned runner required');
const config = { ...c.persistence, scope: c.persistence.listingScope, writer: c.persistence.listingWriter, worker: c.persistence.listingWorker };
const requireMarket = createRequire(new URL('../../../../services/marketplace/package.json', import.meta.url));
const { JobPublication } = requireMarket('./dist/marketplace.js');
const fp = new Pool(config.writer), wp = new Pool(config.worker), bff = new Pool(c.bff), market = new Pool(config.marketplace);
const pools = [fp, wp, bff, market]; pools.forEach(p => p.on('error', () => {}));
after(async () => { await Promise.all(pools.map(p => p.end())); });
async function fixture(mode = 'normal') {
  const readiness = await prepareOwnedJointAttachment({ ...c, experiment: 'JNP-CANCEL-01', profile: OWNED_JOINT_PROFILE,
    environmentKind: mode === 'unapproved-profile' ? 'PRODUCTION' : 'OWNED_DISPOSABLE_TEST' }, async () => {
      await Promise.all([fp.query('SELECT 1'), market.query('SELECT 1'), bff.query('SELECT 1')]);
    });
  const selection = { accountId: randomUUID(), sessionId: randomUUID(), accessToken: 'fixture-server-custody', contextId: randomUUID(), epoch: 'fixture-epoch', fence: 1 };
  const jobId = randomUUID(), command = listingCancellation(selection, jobId, 1);
  await market.query(`INSERT INTO marketplace_job(id,publisher_id,request_id,title,description,budget_minor,original_title,original_description,original_budget_minor)
    VALUES($1,$2,$3,'Fixture','Fixture',100,'Fixture','Fixture',100)`, [jobId, selection.accountId, randomUUID()]);
  let valid = true, commits = 0, calls = 0;
  let ref: ListingJournalReference;
  const proofs = new Map<string, Evidence>();
  const authority: IndependentAuthority<ListingTicketScope> = {
    assertCurrent(scope) { assert.deepEqual(scope, config.scope); },
    assertSettlement(_s, ticket, evidence) { assert.deepEqual(proofs.get(ticket.ticketId), evidence); },
    assertRestore() { throw Error('Protected restore not provisioned'); },
  }; // Synthetic decision snapshots; real restricted PostgreSQL transactions.
  const store = new PostgresFenceStore<ListingTicketScope>(fp, config.scope, { lockMs: 250, statementMs: 1000, expectedRole: 'jnp_fence_writer', expectedDatabase: config.writer.database }, authority, listingCodec);
  const workerStore = new PostgresFenceStore<ListingTicketScope>(wp, config.scope, { lockMs: 250, statementMs: 1000, expectedRole: 'jnp_fence_worker', expectedDatabase: config.writer.database }, authority, listingCodec);
  const journal: PostgresListingJournal = new PostgresListingJournal(store, fp, { async verify(r, s, kind): Promise<Evidence> { const evidence = await verifier.verify(r, s, kind); proofs.set(r.ticketId, evidence); return evidence; } });
  const verifier: ListingReceiptVerifier = new ListingReceiptVerifier(bff, market, journal.marketReceipt.bind(journal), () => { if (!valid) throw Error('Fresh settlement authority unavailable'); });
  const clock = new SystemClock();
  const ticketAuthority = new LocalListingTicketAuthority(clock, { issuer: 'fixture-only', worker: 'fixture-only', audience: 'JNP_LISTING', action: 'CLOSE_LISTING', domain: 'MARKETPLACE_LISTING',
    environment: 'JNP-CANCEL-01', restoreEpoch: config.scope.epoch, operationKey: command.operationId, scopeHash: listingScopeHash(command), bootId: clock.bootId,
    monotonicDeadline: clock.monotonicMs() + 1000, wallDeadline: clock.wallMs() + 1000, settlementMarginMs: 100 }, () => valid);
  const enter = createAwaitableListingLifecycle({
    async enter(r, s, budget) { ref = r; await journal.enter(r, s, budget); },
    recordListingClosed: journal.recordListingClosed.bind(journal), settle: journal.settle.bind(journal), uncertain: journal.uncertain.bind(journal),
  }, ticketAuthority);
  const faultPool = mode !== 'lost-complete' ? bff : new Proxy(bff, { get(target, property) {
    if (property === 'connect') return async () => {
      const client = await target.connect();
      return new Proxy(client, { get(connection, key) {
        if (key === 'query') return async (...args: Parameters<typeof client.query>) => {
          const result = await Reflect.apply(client.query, client, args);
          const sql = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string }).text;
          if (sql === 'COMMIT' && ++commits === 2) throw Error('Lost actual BFF completion ACK');
          return result;
        };
        const value = Reflect.get(connection, key, connection); return typeof value === 'function' ? value.bind(connection) : value;
      } });
    };
    const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  const handler = createListingCancellationHandler({ origin: 'https://fixture.invalid', timeoutMs: 3000, assertDomainAttachmentReady() { readiness.assertAttachment('MARKETPLACE_LISTING'); },
    sessions: { async resolve() { return selection; }, async state() { return 'ACTIVE'; }, async requireCsrf() {}, async requirePublisher() {}, async requireDisclosure() {} },
    enterListing: enter, store: createListingCancellationStore(faultPool),
    async close(_cmd, _selection, budget) {
      calls++; const receipt = await journal.marketReceipt(ref), writer = new PostgresMarketplaceListingReceiptWriter();
      const original = (await store.read(ref.ticketId))!.scope;
      const result = await new JobPublication(market).close({ accountId: selection.accountId, audience: 'MARKETPLACE' }, jobId, 1, {
        assertCurrent() { budget.assertCurrent(); ticketAuthority.assertCurrent(original, ref); }, remainingMs: () => ticketAuthority.remainingMs(original, ref),
        writeReceipt: async (query: import('../../../../apps/marketplace/server/jobs/listing-receipts.ts').ListingTransactionQuery) => {
          await writer.writeInCloseTransaction(query, receipt, command);
          if (mode === 'receipt-failure') throw Error('Fault after receipt INSERT before COMMIT');
        },
      });
      return { status: 200, body: result };
    },
  });
  const run = () => handler(new Request('https://fixture.invalid/api/v1/jobs/' + jobId + '/cancel', { method: 'POST', headers: { Origin: 'https://fixture.invalid', 'Content-Type': 'application/json' }, body: '{"expectedRevision":1}' }), jobId);
  const worker = new ReconciliationWorker(workerStore, { workerId: 'listing:worker', leaseMs: 1000, retryMs: 1, maxAttempts: 3, batchSize: 1 }, {
    async lookup(t) { const evidence = await verifier.verify({ ticketId: t.ticketId, operationKey: t.operationKey, scopeHash: t.scopeHash }, t.scope, 'WRITE_CONFIRMED'); proofs.set(t.ticketId, evidence); return { status: 'SETTLED', evidence }; },
  });
  return { run, jobId, store, journal, worker, revoke() { valid = false; }, reference: () => ref, calls: () => calls,
    async attemptWrongRollback() { const t = (await store.read(ref.ticketId))!; const evidence: Evidence = { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'fixture:wrong-rollback' }; proofs.set(t.ticketId, evidence); return store.confirm(t, evidence, 'listing:fixture'); },
    row: async () => (await market.query('SELECT state,revision FROM marketplace_job WHERE id=$1', [jobId])).rows[0] };
}
test('real PostgreSQL listing journal + actual BFF + Marketplace close atomically confirm both exact receipts', async () => {
  const f = await fixture(); assert.equal((await f.run()).status, 200); assert.deepEqual(await f.row(), { state: 'CLOSED', revision: 2 });
  assert.equal((await f.store.read(f.reference().ticketId))?.state, 'COMMIT_CONFIRMED');
  assert.equal((await fp.query('SELECT active FROM jnp_fence.control')).rows[0].active, 0);
});
test('lost actual BFF completion ACK retains known listing close/guard until fresh leased receipt reconciliation', async () => {
  const f = await fixture('lost-complete'); assert.equal((await f.run()).status, 503); assert.deepEqual(await f.row(), { state: 'CLOSED', revision: 2 });
  assert.equal((await f.store.read(f.reference().ticketId))?.state, 'UNCERTAIN');
  assert.equal((await fp.query('SELECT close_ack FROM jnp_fence.listing_progress WHERE ticket_id=$1', [f.reference().ticketId])).rows[0].close_ack, true);
  await assert.rejects(f.attemptWrongRollback(), (e: unknown) => (e as { code: string }).code === '23514');
  assert.equal((await f.worker.runOnce(new AbortController().signal)).settled, 1);
  assert.equal((await f.store.read(f.reference().ticketId))?.state, 'COMMIT_CONFIRMED');
  assert.equal((await f.worker.runOnce(new AbortController().signal)).examined, 0); assert.equal(f.calls(), 1);
});
test('receipt failure rolls actual Marketplace closure back atomically and keeps root unresolved', async () => {
  const f = await fixture('receipt-failure'); assert.equal((await f.run()).status, 503); assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 });
  const remote = await f.journal.marketReceipt(f.reference()); assert.equal((await market.query('SELECT 1 FROM marketplace_listing_close_receipt WHERE ticket_id=$1', [remote.ticketId])).rowCount, 0);
  assert.equal((await f.store.read(f.reference().ticketId))?.state, 'UNCERTAIN');
});
test('normal listing runtime stays denying without accepting journal, grants or attachment', async () => {
  const handler = createListingCancellationHandler(); assert.equal((await handler(new Request('https://fixture.invalid', { method: 'POST' }), randomUUID())).status, 503);
});
test('production-labelled or unapproved attachment configuration denies actual listing flow before dispatch', async () => {
  const f = await fixture('unapproved-profile'); assert.equal((await f.run()).status, 503); assert.equal(f.calls(), 0);
  assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 });
});
test('real intent row-lock wait rechecks revoked listing ticket before any mutation or remote dispatch', async () => {
  const f = await fixture(), holderPool = new Pool(c.bff), holder = await holderPool.connect(); let pending: Promise<Response> | undefined;
  try {
    await holder.query('BEGIN'); await holder.query('SELECT * FROM bff_listing_cancel_control WHERE id=1 FOR UPDATE');
    const pid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    pending = f.run(); let blocked = false;
    for (let i = 0; i < 60; i++) {
      await holder.query('SELECT pg_stat_clear_snapshot()');
      if ((await holder.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(pid))", [pid])).rowCount) { blocked = true; break; }
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    assert.equal(blocked, true); f.revoke(); await holder.query('ROLLBACK');
    assert.equal((await pending).status, 503); assert.equal(f.calls(), 0); assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 });
    assert.equal((await f.store.read(f.reference().ticketId))?.state, 'UNCERTAIN');
  } finally { await holder.query('ROLLBACK'); holder.release(); if (pending) await pending; await holderPool.end(); }
});
