import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer, type Server } from 'node:http';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { Pool } from 'pg';
import type { QueryConfig } from 'pg';
import { DatabaseSync } from 'node:sqlite';
import { createListingCancellationHandler, ListingAccessDenied, type ListingCancellationDependencies } from '../cancel-listing.ts';
import { createMarketplaceCancellationTransport } from '../marketplace-cancellation.ts';
import { createListingCancellationStore } from '../postgres-cancellation-intent.ts';
import { listingScopeHash } from '../listing-receipts.ts';
import { createListingSessionState } from '../session-quarantine.ts';
import { PostgresAdmissionCustody } from '../../auth/postgres-admission-custody.ts';
import { deniedDependencies } from '../../auth/denied.ts';
import type { Binding, Claim, Dependencies } from '../../auth/ports.ts';
import { POST } from '../../../app/api/v1/jobs/[jobId]/cancel/route.ts';
import { createServiceBff } from '../../../../../packages/bff/http.ts';
import { createInternalClients } from '../../../../../packages/bff/internal-http.ts';

const c = JSON.parse(process.env.LISTING_DISPOSABLE_CONFIG ?? 'null');
assert.match(c?.nonce ?? '', /^[a-f0-9]{16}$/);
assert.deepEqual(JSON.parse(readFileSync(join(c.directory, 'experiment.json'), 'utf8')), { experiment: 'LISTING-CANCEL-REVIEW', nonce: c.nonce });
for (const [kind, prefix] of [['bff', 'listing_bff_'], ['marketplace', 'listing_market_']]) {
  assert.equal(c[kind].host, '127.0.0.1'); assert.equal(c[kind].database, prefix + c.nonce);
}
const marketRequire = createRequire(new URL('../../../../../services/marketplace/package.json', import.meta.url));
const { MarketplaceHttpModule } = marketRequire('./dist/marketplace-http.module.js');
const { AuthSessionWriteAuthority } = marketRequire('./dist/auth-session-write-authority.js');
const { MarketplaceAccessVerifier } = marketRequire('./dist/marketplace-access.js');
const { NestFactory } = marketRequire('@nestjs/core');
const { ForbiddenException } = marketRequire('@nestjs/common');
const { ExperimentFence } = await import(new URL('../../../../../infrastructure/experiments/jnp-cancel-01/src/fence.ts', import.meta.url).href);
const bffPool = new Pool(c.bff), marketPool = new Pool(c.marketplace), observer = new Pool(c.observerMarket), bffObserver = new Pool(c.observerBff);
const pools = [bffPool, marketPool, observer, bffObserver]; for (const pool of pools) pool.on('error', () => {});
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 }), issuer = 'urn:test:listing:issuer';
const verifier = new MarketplaceAccessVerifier(issuer, { async get(kid: string) { return kid === 'fixture' ? keys.publicKey : null; } });
const handlers = new Map<string, ReturnType<typeof createListingCancellationHandler>>();
const states = new Map<string, { auth: number; backendDenied: boolean }>();
let authServer: Server, bffServer: Server, market: { listen(port: number, host: string): Promise<void>; getUrl(): Promise<string>; close(): Promise<void> };
let authOrigin: string, bffOrigin: string, marketOrigin: string;
const address = (server: Server) => 'http://127.0.0.1:' + (server.address() as { port: number }).port;
before(async () => {
  // Real HTTP and JWT validation, explicitly synthetic session-check/service-
  // assertion authority. This is NOT a rerun of the Auth domain/restore suite.
  authServer = createServer(async (request, response) => {
    try {
      assert.equal(request.url, '/internal/v1/auth/session/check'); assert.equal(request.headers.authorization, 'Bearer a.b.c');
      const chunks = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const principal = await verifier.verifyAuthorization(['Bearer ' + JSON.parse(Buffer.concat(chunks).toString()).accessToken]);
      const state = states.get(principal.sessionId)!; response.setHeader('Content-Type', 'application/json');
      if (state.auth !== 200) { response.statusCode = state.auth; response.end(JSON.stringify({ code: state.auth === 401 ? 'SESSION_INVALID' : 'AUTH_UNAVAILABLE' })); return; }
      response.end(JSON.stringify({ status: 'ACTIVE', accountId: principal.accountId, sessionId: principal.sessionId, audience: 'marketplace',
        sessionExpiresAt: new Date(Date.now() + 600000).toISOString(), authenticationMethods: ['PASSWORD'] }));
    } catch { response.statusCode = 401; response.end(JSON.stringify({ code: 'SESSION_INVALID' })); }
  });
  await new Promise<void>(done => authServer.listen(0, '127.0.0.1', done)); authOrigin = address(authServer);
  market = await NestFactory.create(MarketplaceHttpModule.withOptions({ pool: marketPool, issuer,
    keys: { async get(kid: string) { return kid === 'fixture' ? keys.publicKey : null; } },
    writeAuthority: new AuthSessionWriteAuthority(authOrigin + '/internal/v1/auth/session/check', async () => 'a.b.c', {
      async requireWrite(principal: { sessionId: string }) { if (states.get(principal.sessionId)?.backendDenied) throw new ForbiddenException(); },
    }),
  }), { logger: false, abortOnError: false });
  await market.listen(0, '127.0.0.1'); marketOrigin = await market.getUrl();
  bffServer = createServer(async (incoming, outgoing) => {
    const jobId = /^\/api\/v1\/jobs\/([^/]+)\/cancel$/.exec(incoming.url ?? '')?.[1];
    const handler = jobId && handlers.get(jobId); if (!handler) { outgoing.statusCode = 404; outgoing.end(); return; }
    const request = new Request(bffOrigin + incoming.url, { method: incoming.method,
      headers: incoming.headers as HeadersInit, body: Readable.toWeb(incoming) as ReadableStream, duplex: 'half' } as RequestInit);
    const result = await handler(request, jobId);
    outgoing.writeHead(result.status, Object.fromEntries(result.headers)); outgoing.end(Buffer.from(await result.arrayBuffer()));
  });
  await new Promise<void>(done => bffServer.listen(0, '127.0.0.1', done)); bffOrigin = address(bffServer);
});
after(async () => {
  for (const server of [bffServer, authServer]) { server?.closeAllConnections(); if (server) await new Promise<void>(done => server.close(() => done())); }
  await market?.close(); for (const pool of pools) await pool.end();
});
async function fixture(index: number, mode = 'success') {
  const record = c.records[index], state = { auth: mode === 'auth503' ? 503 : mode === 'invalid' ? 401 : 200, backendDenied: mode === 'backend403' };
  states.set(record.sessionId, state);
  const now = Math.floor(Date.now() / 1000), encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = encode({ alg: 'RS256', typ: 'at+jwt', kid: 'fixture' }) + '.' + encode({ iss: issuer, aud: 'marketplace', sub: record.accountId,
    sid: record.sessionId, jti: randomUUID().replaceAll('-', ''), iat: now, exp: now + 300, auth_time: now - 10, amr: ['pwd'] });
  const token = unsigned + '.' + sign('sha256', Buffer.from(unsigned), keys.privateKey).toString('base64url');
  const selection = { accountId: record.accountId, sessionId: record.sessionId, accessToken: token, contextId: record.contextId, epoch: 'listing-fixture-bff', fence: 1 };
  const binding: Binding = { callerIssuer: 'urn:test:listing:bff', serviceAudience: 'urn:test:listing:auth', application: 'MARKETPLACE',
    contextBinding: record.contextId, operationId: record.operationId, bffEpoch: selection.epoch, operationFence: 1, selectionGeneration: 1,
    admission: { namespaceId: record.namespaceId, epoch: record.epoch, attemptComponent: record.attemptComponent, attemptId: record.attemptId } };
  const admission = { namespaceId: binding.admission.namespaceId, epoch: binding.admission.epoch, attemptComponent: binding.admission.attemptComponent };
  const prepared = { ...binding, admission };
  let recovery: Claim | null = index === 2 ? { jobId: record.recoveryJobId, fence: 1, binding: prepared } : null;
  const quarantine = new PostgresAdmissionCustody(bffPool, { acquireMs: 1000, transactionMs: 4000, statementMs: 1000, lockMs: 400, leaseMs: 60000, maxInFlight: 2 },
    { assertCurrent(epoch) { assert.equal(epoch, selection.epoch); } });
  const selectionRecord = { binding, audience: 'marketplace' as const, sessionId: record.sessionId, accessToken: token,
    accessExpiresAt: Date.now() + 300000, sessionExpiresAt: Date.now() + 600000, authenticatedContextId: record.contextId };
  const deps: Dependencies = { ...deniedDependencies,
    store: { ...deniedDependencies.store, select: async () => selectionRecord, isDisabledForRecovery: claim => quarantine.isDisabledForRecovery(claim) },
    auth: { ...deniedDependencies.auth, async current() {
      const response = await fetch(authOrigin + '/internal/v1/auth/session/check', { method: 'POST', headers: { Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken: token }) });
      if (response.status === 401) return { audience: 'marketplace', sessionId: record.sessionId, status: 'INVALID' };
      if (response.status !== 200) throw Error('Auth unavailable');
      const body = await response.json(); return { audience: body.audience, sessionId: body.sessionId, status: body.status };
    } },
  };
  const sessionState = createListingSessionState({ deps,
    async grantFor() { return { kind: 'AUTHENTICATED', binding, authenticatedContextId: record.contextId }; }, async recoveryFor() { return recovery; } });
  const fence = new ExperimentFence(join(c.directory, 'listing-' + index + '.sqlite'), 'LISTING-CANCEL-REVIEW', 'listing-review-epoch', () => 0, true);
  // Non-terminal listing evidence is durable and separate from cancellation /
  // BFF-intent settlement. This is fixture-only, not the pending #297 adapter.
  const journal = new DatabaseSync(join(c.directory, 'listing-' + index + '.sqlite'));
  journal.exec('CREATE TABLE listing_close_ack(operation_id text PRIMARY KEY,job_id text NOT NULL,publisher_id text NOT NULL,revision integer NOT NULL)');
  let revoked = false, allowance = 900, commits = 0;
  const sqlLimits: number[] = [], sqlEvents: string[] = [];
  let dispatches = 0, ready = true, disclosure = true;
  const close = createMarketplaceCancellationTransport({ origin: marketOrigin, allowDisposableLoopback: true, async fetcher(url, init) {
    dispatches++; if (mode === 'backend503') state.auth = 503;
    const response = await fetch(url, init);
    if (mode === 'lost-ack' && response.status === 200) { await response.arrayBuffer(); throw Error('Lost actual listing response'); }
    if (mode === 'post-quarantine') recovery = await quarantine.disableAndClaimAdmission(prepared);
    if (mode === 'disclosure') disclosure = false;
    return response;
  } });
  const intentPool = new Proxy(bffPool, { get(target, key) {
    if (key === 'connect') return async () => {
      const client = await target.connect(); let previous = '';
      return new Proxy(client, { get(connection, property) {
        if (property === 'query') return async (input: string | (QueryConfig & { query_timeout?: number }), values?: unknown[]) => {
          const sql = typeof input === 'string' ? input : input.text; sqlEvents.push(sql);
          const result = await connection.query(input, values);
          if (typeof input !== 'string' && sql.startsWith('SELECT set_config')) sqlLimits.push(...input.values!.map(Number));
          const change = () => { if (mode.startsWith('expired')) allowance = 0; else revoked = true; };
          if ((mode.endsWith('lock') && sql.includes('SELECT command')) ||
              (mode.endsWith('mutation') && sql.startsWith('SELECT set_config') && previous.includes('SELECT command')) ||
              (mode.endsWith('commit') && sql.startsWith('SELECT set_config') && previous.startsWith('INSERT'))) change();
          if (!sql.startsWith('SELECT set_config')) previous = sql;
          if (mode === 'receipt-fault' && sql.startsWith('INSERT INTO bff_listing_cancel_receipt')) throw Error('Failed after receipt insert, before COMMIT');
          if (sql === 'COMMIT') { commits++; if (mode === 'intent-ack' || (mode === 'complete-ack' && commits === 2)) throw Error('Lost actual intent ACK'); }
          return result;
        };
        const value = Reflect.get(connection, property, connection); return typeof value === 'function' ? value.bind(connection) : value;
      } });
    };
    const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  const options: ListingCancellationDependencies = {
    origin: bffOrigin, timeoutMs: 3000, assertDomainAttachmentReady() { if (!ready) throw Error('Gate disabled'); },
    sessions: { async resolve() { if (mode === '401') throw new ListingAccessDenied(401); if (mode === '403') throw new ListingAccessDenied(403); return selection; },
      state: sessionState, async requireCsrf(request) { if (request.headers.get('x-csrf-token') !== 'fixture') throw new ListingAccessDenied(403); },
      async requirePublisher() {}, async requireDisclosure() { if (!disclosure) throw new ListingAccessDenied(403); } },
    store: createListingCancellationStore(intentPool), close,
    enterListing(command, budget) {
      // Proposed LISTING-only fixture owner, NOT an Auth grant/resource binding.
      // The generic merged journal guards the entire dispatched command interval.
      const permit = fence.issue({ operationId: 'listing:' + command.operationId, invocationId: randomUUID(), ownerFence: command.fence }, 'listing-review-epoch', 1000);
      const entry = fence.enterTransaction(permit);
      return { assertCurrent() { budget.assertCurrent(); if (revoked) throw Error('Ticket revoked'); assert.ok(fence.remainingMs(permit) > 100); },
        intentReceipt: Object.freeze({ domain: 'MARKETPLACE_LISTING' as const, stage: 'BFF_INTENT_COMPLETE' as const, ticketId: randomUUID(), operationKey: command.operationId, scopeHash: listingScopeHash(command), evidenceId: 'fixture-close-and-intent' }),
        remainingMs() { return Math.min(allowance, budget.remainingMs(), fence.remainingMs(permit) - 100); },
        listingClosed() { journal.prepare('INSERT OR IGNORE INTO listing_close_ack VALUES(?,?,?,?)').run(command.operationId, command.jobId, command.publisherId, command.expectedRevision + 1); },
        confirmed(kind) { fence.settleTransaction(entry, { kind: kind === 'WRITE_CONFIRMED' ? 'COMMIT_CONFIRMED' : 'ROLLBACK_CONFIRMED', evidenceId: 'listing-http-ack:' + permit.permitId }); },
        uncertain() { fence.uncertain(entry); } };
    },
  };
  handlers.set(record.jobId, createListingCancellationHandler(options));
  return { record, selection, fence, state,
    post: () => fetch(bffOrigin + '/api/v1/jobs/' + record.jobId + '/cancel', { method: 'POST', headers: { Origin: bffOrigin, 'Content-Type': 'application/json', 'x-csrf-token': 'fixture' }, body: '{"expectedRevision":1}' }),
    row: async () => (await observer.query('SELECT state,revision FROM marketplace_job WHERE id=$1', [record.jobId])).rows[0],
    intents: async () => (await bffObserver.query('SELECT command,complete FROM bff_listing_cancel_intent WHERE command->>\'jobId\'=$1', [record.jobId])).rows,
    receipts: async () => (await bffObserver.query('SELECT * FROM bff_listing_cancel_receipt WHERE operation_key IN (SELECT operation_id FROM bff_listing_cancel_intent WHERE command->>\'jobId\'=$1)', [record.jobId])).rows,
    dispatches: () => dispatches, sqlLimits, sqlEvents, expire() { allowance = 0; }, revoke() { revoked = true; }, allowance(value: number) { allowance = value; },
    knownClose: () => journal.prepare('SELECT * FROM listing_close_ack').all(), disable() { ready = false; }, close() { journal.close(); fence.close(); },
  };
}

test('real BFF HTTP closes the publisher listing via actual JWT/service/SQL and confirms durable intent', async () => {
  const f = await fixture(0);
  try { const response = await f.post(); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { code: 'JOB_CLOSED', job: { id: f.record.jobId, state: 'CLOSED', revision: 2 } });
    assert.deepEqual(await f.row(), { state: 'CLOSED', revision: 2 }); assert.equal((await f.intents())[0].complete, true);
    assert.equal((await f.receipts()).length, 1);
    assert.equal(response.headers.get('set-cookie'), null); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await f.post()).status, 200); assert.equal(f.dispatches(), 1); assert.equal(f.fence.unresolved().length, 0);
  } finally { f.close(); }
});
for (const [index, mode] of [[1, 'auth503'], [2, 'quarantine'], [3, '401'], [4, '403'], [5, 'invalid']] as const)
  test(`real BFF ${mode} preflight prevents listing mutation and intent replacement`, async () => {
    const f = await fixture(index, mode);
    try { const response = await f.post(); assert.equal(response.status, mode === '401' || mode === 'invalid' ? 401 : mode === '403' ? 403 : 503);
      if (mode === 'quarantine') assert.deepEqual(await response.json(), { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING', session: 'QUARANTINED' });
      assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 }); assert.equal((await f.intents()).length, 0); assert.equal(f.dispatches(), 0);
    } finally { f.close(); }
  });
for (const [index, mode] of [[6, 'backend503'], [7, 'lost-ack']] as const) test(`real ${mode} retains listing scope, durable pending intent and external fence without retry`, async () => {
  const f = await fixture(index, mode);
  try { const response = await f.post(); assert.equal(response.status, 503); assert.equal((await response.json()).recovery, 'PENDING');
    assert.deepEqual(await f.row(), { state: mode === 'lost-ack' ? 'CLOSED' : 'OPEN', revision: mode === 'lost-ack' ? 2 : 1 });
    const original = await f.intents(); assert.equal(original.length, 1); assert.equal(original[0].complete, false); assert.equal(f.fence.unresolved().length, 1);
    assert.equal((await f.post()).status, 503); assert.equal(f.dispatches(), 1); assert.deepEqual(await f.intents(), original);
  } finally { f.close(); }
});
test('actual service pre-write permission denial stays 403 and never closes a listing', async () => {
  const f = await fixture(8, 'backend403');
  try { assert.equal((await f.post()).status, 403); assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 }); assert.equal(f.fence.unresolved().length, 0); }
  finally { f.close(); }
});
for (const [index, mode] of [[9, 'disclosure'], [12, 'post-quarantine']] as const) test(`post-write ${mode} withholds listing disclosure without rolling back known SQL`, async () => {
  const f = await fixture(index, mode);
  try { const response = await f.post(); assert.equal(response.status, 503); const body = await response.json(); assert.equal(body.recovery, 'PENDING');
    if (mode === 'post-quarantine') assert.equal(body.session, 'QUARANTINED');
    assert.deepEqual(await f.row(), { state: 'CLOSED', revision: 2 }); assert.equal((await f.intents())[0].complete, true); assert.equal(f.fence.unresolved().length, 0);
  } finally { f.close(); }
});
test('false attachment gates deny real HTTP and the actual Next route before any Auth/domain work', async () => {
  const f = await fixture(10); f.disable();
  try { assert.equal((await f.post()).status, 503); assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 }); assert.equal(f.dispatches(), 0);
    const result = await POST(new Request(bffOrigin, { method: 'POST' }), { params: Promise.resolve({ jobId: f.record.jobId }) }); assert.equal(result.status, 503);
  } finally { f.close(); }
});
test('direct restricted LOGIN connections reject DDL and unrelated database/table mutation', async () => {
  for (const [pool, expected] of [[bffPool, 'listing_bff_runtime'], [marketPool, 'listing_market_runtime']] as const) {
    const row = (await pool.query('SELECT current_user,session_user')).rows[0]; assert.equal(row.current_user, expected); assert.equal(row.session_user, expected);
    await assert.rejects(pool.query('CREATE TABLE forbidden(id integer)'), (error: { code: string }) => error.code === '42501');
  }
  await assert.rejects(marketPool.query('UPDATE marketplace_job SET publisher_id=$1', [randomUUID()]), (error: { code: string }) => error.code === '42501');
  await assert.rejects(bffPool.query('DROP TABLE bff_listing_cancel_intent'), (error: { code: string }) => error.code === '42501');
  for (const sql of ["UPDATE bff_listing_cancel_receipt SET evidence_id='changed'", 'DELETE FROM bff_listing_cancel_receipt'])
    await assert.rejects(bffPool.query(sql), (error: { code: string }) => error.code === '42501');
});
test('lost real BFF reservation acknowledgement preserves intent and prevents any listing dispatch', async () => {
  const f = await fixture(11, 'intent-ack');
  try { assert.equal((await f.post()).status, 503); const original = await f.intents(); assert.equal(original.length, 1); assert.equal(original[0].complete, false);
    assert.equal(f.dispatches(), 0); assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 }); assert.equal(f.fence.unresolved().length, 1);
    assert.equal((await f.post()).status, 503); assert.deepEqual(await f.intents(), original); assert.equal(f.dispatches(), 0);
  } finally { f.close(); }
});
test('durable listing intent capacity exhaustion denies before dispatch without deleting old operations', async () => {
  const f = await fixture(13), count = Number((await bffPool.query('SELECT count(*) AS n FROM bff_listing_cancel_intent')).rows[0].n);
  await bffPool.query('UPDATE bff_listing_cancel_control SET max_records=$1 WHERE id=1', [count]);
  try { assert.equal((await f.post()).status, 503); assert.equal((await f.intents()).length, 0); assert.equal(f.dispatches(), 0);
    assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 }); assert.equal(Number((await bffPool.query('SELECT count(*) AS n FROM bff_listing_cancel_intent')).rows[0].n), count);
  } finally { await bffPool.query('UPDATE bff_listing_cancel_control SET max_records=100 WHERE id=1'); f.close(); }
});
test('lost completion COMMIT ACK keeps known remote close separate from unresolved BFF intent and capacity', async () => {
  const f = await fixture(20, 'complete-ack');
  try {
    const response = await f.post(); assert.equal(response.status, 503); assert.equal((await response.json()).recovery, 'PENDING');
    assert.deepEqual(await f.row(), { state: 'CLOSED', revision: 2 });
    const original = await f.intents(); assert.equal(original[0].complete, true); // Fault injected AFTER actual completion COMMIT.
    const known = f.knownClose(); assert.equal(known.length, 1); assert.equal(known[0].job_id, f.record.jobId);
    const retained = f.fence.unresolved(); assert.equal(retained.length, 1); assert.equal(retained[0].state, 'UNCERTAIN');
    assert.throws(() => f.fence.transition('listing-review-epoch', 'replacement-epoch'));
    assert.equal(f.sqlEvents.filter(sql => sql === 'COMMIT').length, 2); assert.ok(!f.sqlEvents.includes('ROLLBACK'));
    assert.equal((await f.post()).status, 503); assert.equal(f.dispatches(), 1);
    assert.deepEqual(await f.intents(), original); assert.deepEqual(f.knownClose(), known); assert.deepEqual(f.fence.unresolved(), retained);
  } finally { f.close(); }
});
for (const [index, mode] of [[14, 'revoked-lock'], [15, 'expired-lock'], [16, 'revoked-mutation'], [17, 'expired-mutation'], [18, 'revoked-commit'], [19, 'expired-commit']] as const)
  test(`real intent SQL ${mode} denies the boundary and rolls back without dispatching listing closure`, async () => {
    const f = await fixture(index, mode);
    try {
      assert.equal((await f.post()).status, 503); assert.equal(f.dispatches(), 0); assert.equal((await f.intents()).length, 0);
      assert.deepEqual(await f.row(), { state: 'OPEN', revision: 1 }); assert.ok(f.sqlEvents.includes('ROLLBACK')); assert.ok(!f.sqlEvents.includes('COMMIT'));
      assert.equal(f.fence.unresolved().length, 1);
    } finally { f.close(); }
  });
test('actual row-lock wait samples revoked ticket authority only after the row lock is acquired', async () => {
  const f = await fixture(21), holder = await bffPool.connect();
  let result: Promise<Response> | undefined;
  try {
    await holder.query('BEGIN'); await holder.query('SELECT max_records FROM bff_listing_cancel_control WHERE id=1 FOR UPDATE');
    const pid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    result = f.post(); let blocked = false;
    for (let i = 0; i < 60; i++) {
      await holder.query('SELECT pg_stat_clear_snapshot()');
      const rows = (await holder.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(pid))", [pid])).rows;
      if (rows.length) { blocked = true; break; } await new Promise(resolve => setTimeout(resolve, 2));
    }
    assert.equal(blocked, true); f.revoke(); await holder.query('ROLLBACK');
    assert.equal((await result).status, 503); assert.equal(f.dispatches(), 0); assert.equal((await f.intents()).length, 0);
    assert.equal(f.fence.unresolved().length, 1);
  } finally { await holder.query('ROLLBACK'); holder.release(); if (result) await result; f.close(); }
});
test('real SQL statement settings use the ticket remainder rather than pool/outer request ceilings', async () => {
  const f = await fixture(22); f.allowance(500);
  try { assert.equal((await f.post()).status, 200); assert.ok(f.sqlLimits.length > 0); assert.ok(f.sqlLimits.every(n => n >= 1 && n <= 500)); }
  finally { f.close(); }
});

test('receipt INSERT and BFF completion roll back together, without undoing the separately committed listing', async () => {
  const f = await fixture(23, 'receipt-fault');
  try {
    assert.equal((await f.post()).status, 503); assert.equal(f.dispatches(), 1);
    assert.deepEqual(await f.row(), { state: 'CLOSED', revision: 2 });
    assert.equal((await f.intents())[0].complete, false); assert.deepEqual(await f.receipts(), []);
    assert.equal(f.knownClose().length, 1); assert.equal(f.fence.unresolved().length, 1);
    assert.equal((await f.post()).status, 503); assert.equal(f.dispatches(), 1);
  } finally { f.close(); }
});

test('new BFF job lookup client uses actual Marketplace HTTP/JWT/PostgreSQL and withholds private publisher identity', async () => {
  const f = await fixture(24);
  try {
    const clients = createInternalClients({ marketplace: { origin: marketOrigin, timeoutMs: 1000, maxInFlight: 1, failureThreshold: 2, cooldownMs: 1000, allowDisposableLoopback: true } });
    const bff = createServiceBff({ origin: bffOrigin, audience: 'MARKETPLACE', timeoutMs: 2000, assertReady() {}, clients,
      authority: { async resolve() { return { audience: 'MARKETPLACE', contextId: f.selection.contextId }; }, async requireCsrf() {}, async csrfToken() { return 'fixture'; },
        async credentials() { return { authorization: 'Bearer ' + f.selection.accessToken }; }, async requireDisclosure() {}, async beginMutation() { throw Error('Read only'); } } });
    const response = await bff(new Request(bffOrigin + '/api/v1/jobs/' + f.record.jobId), ['jobs', f.record.jobId]);
    assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.id, f.record.jobId); assert.equal(body.title, 'Disposable listing');
    assert.equal(body.publisherId, undefined); assert.equal(body.accessToken, undefined); assert.equal(response.headers.get('set-cookie'), null);
  } finally { f.close(); }
});
