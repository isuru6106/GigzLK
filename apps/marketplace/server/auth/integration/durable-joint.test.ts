import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync, randomBytes, randomUUID, sign, X509Certificate } from 'node:crypto';
import { createServer, request as httpsRequest, type Server } from 'node:https';
import { connect as tlsConnect, getCACertificates } from 'node:tls';
import type { AddressInfo } from 'node:net';
import type { RequestListener } from 'node:http';
import { Readable } from 'node:stream';
import { Pool } from 'pg';
import { PostgresAdmissionCustody, type CustodyRestoreFence, type CustodyTransactionContext, type CustodyTransactionLifecycle } from '../postgres-admission-custody.ts';
import { MarketplaceAuth } from '../orchestrator.ts';
import { createAdmissionCancellationAdapter, admissionCancellationPath } from '../admission-cancellation-adapter.ts';
import { admissionReference, cancellationRegistration } from '../admission-recovery.ts';
import { deniedDependencies } from '../denied.ts';
import { collectPoolInventory, readPgPool } from '../jnp-pool-inventory.ts';
import type { AdmissionBinding, AdmissionRecoveryAuthorization, Claim, Dependencies } from '../ports.ts';
import { createInternalClients } from '../../../../../packages/bff/internal-http.ts';

// Executed ONLY by run-durable-tests.mjs, which owns both fresh databases.
const nonce = process.env.BFF_ISOLATED_TEST_RUN;
for (const [name, prefix] of [['BFF_CUSTODY_TEST_URL', 'bff_joint_'], ['AUTH_JOINT_TEST_URL', 'auth_joint_']]) {
  const url = new URL(process.env[name] ?? 'invalid:');
  assert.ok(nonce && /^[a-f0-9]{16}$/.test(nonce));
  assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.pathname, '/' + prefix + nonce);
}
const authRequire = createRequire(new URL('../../../../../services/auth/package.json', import.meta.url));
const { DatabaseService } = authRequire('./dist/database.service.js');
const { AssertionReplayService } = authRequire('./dist/service-auth/assertion-replay.service.js');
const { RecoveryRuntimeService } = authRequire('./dist/recovery-runtime/recovery-runtime.service.js');
const { RecoveryRuntimeController } = authRequire('./dist/recovery-runtime/recovery-runtime.controller.js');
const { RecoveryGrantStore, RecoveryRestoreAuthority } = authRequire('./dist/recovery-runtime/recovery-store.js');
const { parseRecoveryConfig } = authRequire('./dist/recovery-runtime/recovery-config.js');
const { configureHttp } = authRequire('./dist/configure-http.js');
const { Test } = authRequire('@nestjs/testing');
const budgets = Object.freeze({ acquireMs: 1000, transactionMs: 4000, statementMs: 1000, lockMs: 400, leaseMs: 60000, maxInFlight: 4 });
const bffEpoch = 'isolated-bff-' + nonce, authEpoch = randomUUID(), restoreEpoch = randomUUID(), namespaceId = randomUUID();
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const worker = Object.freeze({ issuer: 'urn:test:joint:worker', subject: 'joint-worker', serviceAudience: 'urn:test:joint:recovery', grantIssuer: 'urn:test:joint:grant-owner' });
const config = parseRecoveryConfig({ restoreEpoch,
  registrations: [{ issuer: worker.issuer, subject: worker.subject, audience: worker.serviceAudience, grantIssuer: worker.grantIssuer,
    ...cancellationRegistration, method: 'POST', path: admissionCancellationPath,
    keys: [{ kid: 'ephemeral-test', pem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() }] }],
  budgets: { bodyBytes: 4096, overallMs: 15000, maxWaitMs: 500, transactionMs: 3000, statementMs: 1000, lockMs: 400,
    maxInFlight: 4, maxGrantAgeMs: 60000, fenceGlobal: 500, fencePerCaller: 500 } });
const admin = new Pool({ connectionString: process.env.BFF_CUSTODY_TEST_URL, max: 3 });
const pools: Pool[] = [];
const loginRole = 'bff_joint_runtime';
const insertColumns = 'caller_issuer,context_binding,binding,job_id';
const updateColumns = 'admission,lease_fence,lease_until,custody_ciphertext,disabled_at,deleted_at,recovery_pending,completed_at,auth_status';
let loginUrl: string | undefined, loginProvisioned = false;
const restore: CustodyRestoreFence = { assertCurrent(epoch) { assert.equal(epoch, bffEpoch); } }; // Explicit test fixture, not protected production authority.
function pool() {
  assert.ok(loginUrl, 'Restricted LOGIN must be provisioned in the owned disposable cluster first');
  // Every custody adapter pool authenticates directly. No owner credentials or
  // startup SET ROLE are present on these connections.
  const p = new Pool({ connectionString: loginUrl, max: 4, connectionTimeoutMillis: 1000,
    query_timeout: 2000, options: '-c search_path=pg_catalog,public' });
  p.on('error', () => {}); // Idle connection failure is not a credential log.
  pools.push(p); return p;
}
let shared: Pool | undefined;
function store(p = (shared ??= pool()), gate = restore) { return new PostgresAdmissionCustody(p, budgets, gate); }
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve };
}
function binding(): AdmissionBinding {
  return { callerIssuer: 'urn:test:joint:bff', serviceAudience: 'urn:test:joint:auth', application: 'MARKETPLACE',
    contextBinding: randomUUID(), operationId: randomUUID(), bffEpoch, selectionGeneration: 1, operationFence: 1,
    admission: { namespaceId, epoch: authEpoch, attemptComponent: randomUUID() } };
}
function confirmation(b: AdmissionBinding) { return { ...admissionReference(b), status: 'AUTH_ADMISSION_CANCELLED' as const }; }
async function record(b: AdmissionBinding) {
  const result = await admin.query('SELECT *,custody_ciphertext IS NOT NULL AS has_ciphertext FROM bff_admission_custody WHERE caller_issuer=$1 AND context_binding=$2', [b.callerIssuer, b.contextBinding]);
  return result.rows[0];
}
async function prepared() {
  const custody = store(), b = binding();
  assert.equal(await custody.reserve(b), 'RESERVED'); assert.equal(await custody.prepareAdmission(b), 'COMMITTED');
  // Simulate existing encrypted custody from another writer. No access token,
  // key or credential is installed; this is an opaque random-byte fixture.
  await admin.query('UPDATE bff_admission_custody SET custody_ciphertext=$3 WHERE caller_issuer=$1 AND context_binding=$2', [b.callerIssuer, b.contextBinding, randomBytes(48)]);
  return { custody, b };
}
async function disabled() {
  const value = await prepared();
  const claim = await value.custody.disableAndClaimAdmission(value.b); assert.ok(claim);
  return { ...value, claim };
}

const authDb = new DatabaseService();
let authGateEnabled = true;
const authGate = { assertCurrent(epoch: string) { if (!authGateEnabled || epoch !== restoreEpoch) throw Error('Test restore fence'); } };
const grantStore = new RecoveryGrantStore(authDb);
const runtime = new RecoveryRuntimeService(authDb, new AssertionReplayService(authDb), { value: config }, grantStore, authGate);
type TestResponse = { json: (body: unknown) => unknown; status(n: number): void;
  statusCode: number; setHeader(k: string, v: string): void; end(body?: string): void; socket: { destroy(): void } };
type TestApp = { use(handler: (request: unknown, response: TestResponse, next: () => void) => void): void;
  init(): Promise<void>; close(): Promise<void>; getHttpAdapter(): { getInstance(): RequestListener } };
let server: Server, app: TestApp, endpoint: string;
type Fault = { mutate?: (body: Record<string, unknown>) => unknown; raw?: string; status?: number; disconnect?: boolean;
  entered?: ReturnType<typeof deferred>; release?: ReturnType<typeof deferred> };
let fault: Fault | undefined;
const observed: { status: number; code?: unknown; outcome?: unknown }[] = [];
let redirectRequests = 0;
const socketPath = process.env.BFF_TEST_TLS_SOCKET;
function transport(url: string, init: RequestInit): Promise<Response> {
  if (!socketPath) return fetch(url, init); // CI: unchanged native fetch over TCP HTTPS.
  // Local-only real HTTP/TLS over an OS socket to avoid antivirus TCP TLS
  // substitution. CA and hostname validation remain enabled. No runtime hook.
  return new Promise((done, reject) => {
    const target = new URL(url);
    const req = httpsRequest({ socketPath, servername: 'localhost', hostname: 'localhost', method: init.method,
      path: target.pathname, headers: Object.fromEntries(new Headers(init.headers)), signal: init.signal ?? undefined }, response => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
      done(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, { status: response.statusCode, headers }));
    });
    req.once('error', reject); req.end(String(init.body));
  });
}

before(async () => {
  assert.equal(getCACertificates('extra').length, 1, 'Disposable test CA must be loaded at process startup');
  await admin.query("INSERT INTO bff_admission_control(id,epoch,enabled,max_records) VALUES(1,$1,true,500)", [bffEpoch]);
  const password = randomBytes(24).toString('hex');
  const bffDatabase = 'bff_joint_' + nonce, authDatabase = 'auth_joint_' + nonce;
  // Owner-only setup inside the runner's NEW databases. Never a provisioning
  // endpoint, production grant or supplied external database.
  await admin.query(`REVOKE ALL ON DATABASE "${bffDatabase}" FROM PUBLIC`);
  await admin.query(`REVOKE CONNECT ON DATABASE "${authDatabase}" FROM PUBLIC`);
  await admin.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await admin.query(`CREATE ROLE ${loginRole} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
  loginProvisioned = true;
  await admin.query(`GRANT CONNECT ON DATABASE "${bffDatabase}" TO ${loginRole}`);
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${loginRole}`);
  await admin.query(`GRANT SELECT,INSERT(${insertColumns}),UPDATE(${updateColumns}) ON bff_admission_custody TO ${loginRole}`);
  await admin.query(`GRANT SELECT,UPDATE(id) ON bff_admission_control TO ${loginRole}`);
  // Unrelated owner-only fixtures for exact SQLSTATE permission negatives.
  await admin.query("CREATE TABLE bff_login_unrelated(id integer PRIMARY KEY,value text NOT NULL); INSERT INTO bff_login_unrelated VALUES(1,'owner-only-fixture')");
  await admin.query('CREATE SEQUENCE bff_login_unrelated_sequence');
  const restricted = new URL(process.env.BFF_CUSTODY_TEST_URL!);
  restricted.username = loginRole; restricted.password = password; loginUrl = restricted.href;
  const clocks = await authDb.client.$queryRaw`SELECT clock_timestamp() AS now`;
  const hour = BigInt(Math.floor(clocks[0].now.getTime() / 3600000));
  await authDb.client.authAdmissionControl.create({ data: { id: 'admission', epoch: authEpoch, enabled: true, activeHour: hour, closedThroughHour: hour - BigInt(1) } });
  await authDb.client.authAdmissionNamespace.create({ data: { id: namespaceId, epoch: authEpoch, hour, openedAt: clocks[0].now } });
  const testModule = await Test.createTestingModule({ controllers: [RecoveryRuntimeController], providers: [{ provide: RecoveryRuntimeService, useValue: runtime }] }).compile();
  app = testModule.createNestApplication({ logger: false }); configureHttp(app);
  app.use((request: unknown, response: TestResponse, next: () => void) => {
    if ((request as { url?: string }).url === '/must-not-follow') redirectRequests++;
    const original = response.json.bind(response);
    response.json = body => {
      const value = body as Record<string, unknown>;
      observed.push({ status: response.statusCode, code: value.code, outcome: value.status });
      const current = fault;
      const send = () => {
        if (current?.disconnect) { response.socket.destroy(); return response; }
        if (current?.status) response.status(current.status);
        if (current?.status === 307) response.setHeader('Location', endpoint + '/must-not-follow');
        if (current?.raw !== undefined) { response.setHeader('Content-Type', 'application/json'); response.end(current.raw); return response; }
        return original(current?.mutate ? current.mutate(body as Record<string, unknown>) : body);
      };
      if (current?.entered && current.release) {
        current.entered.resolve(); void current.release.promise.then(send); return response;
      }
      return send();
    }; next();
  });
  await app.init();
  server = createServer({ key: readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'server.key')),
    cert: readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'server.crt')) + '\n' + readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'ca.crt')) }, app.getHttpAdapter().getInstance());
  server.requestTimeout = 5000; server.headersTimeout = 5000;
  if (socketPath) { await new Promise<void>(done => server.listen(socketPath, done)); endpoint = 'https://localhost'; }
  else { await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); endpoint = `https://127.0.0.1:${(server.address() as AddressInfo).port}`; }
  assert.ok(getCACertificates('default').includes(getCACertificates('extra')[0]), 'Test CA must be in default trust');
  const root = new X509Certificate(readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'ca.crt')));
  const leaf = new X509Certificate(readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'server.crt')));
  assert.ok(root.ca && leaf.verify(root.publicKey), 'Disposable leaf must chain to the test CA');
});
after(async () => {
  fault?.release?.resolve();
  if (server) { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
  await app?.close(); await authDb.onModuleDestroy();
  try {
    await Promise.all(pools.map(p => p.end()));
    if (loginProvisioned) {
      // The role owns nothing. Revoke only its test ACLs; preserve all custody
      // rows and denial evidence. The parent then destroys its whole cluster.
      await admin.query(`REVOKE ALL ON bff_admission_custody,bff_admission_control FROM ${loginRole}`);
      await admin.query(`REVOKE INSERT(${insertColumns}),UPDATE(${updateColumns}) ON bff_admission_custody FROM ${loginRole}`);
      await admin.query(`REVOKE UPDATE(id) ON bff_admission_control FROM ${loginRole}`);
      await admin.query(`REVOKE ALL ON SCHEMA public FROM ${loginRole}`);
      await admin.query(`REVOKE ALL ON DATABASE "bff_joint_${nonce}" FROM ${loginRole}`);
      await admin.query(`DROP ROLE ${loginRole}`);
      const removed = await admin.query('SELECT count(*)::integer AS n FROM pg_roles WHERE rolname=$1', [loginRole]);
      assert.equal(removed.rows[0].n, 0);
    }
  } finally { await admin.end(); }
});
async function grant(b: AdmissionBinding) {
  const clocks = await authDb.client.$queryRaw`SELECT clock_timestamp() AS now`;
  const now = clocks[0].now.getTime();
  return authDb.client.authRecoveryWorkerGrant.create({ data: { id: randomUUID(), version: 1,
    workerIssuer: worker.issuer, workerSubject: worker.subject, serviceAudience: worker.serviceAudience, grantIssuer: worker.grantIssuer,
    callerIssuer: b.callerIssuer, contextBinding: b.contextBinding, namespaceId: b.admission.namespaceId,
    attemptComponent: b.admission.attemptComponent, admissionEpoch: authEpoch, restoreEpoch,
    issuedAt: new Date(now - 1000), expiresAt: new Date(now + 300000) } });
}
function assertion(mode = 'valid') {
  const now = Math.floor(Date.now() / 1000), encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const text = encode({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'ephemeral-test' }) + '.' +
    encode({ iss: worker.issuer, sub: worker.subject, aud: worker.serviceAudience, jti: randomUUID().replaceAll('-', ''),
      iat: mode === 'expired' ? now - 120 : now, exp: mode === 'expired' ? now - 90 : now + 30 });
  return text + '.' + (mode === 'invalid' ? Buffer.alloc(256).toString('base64url') : sign('RSA-SHA256', Buffer.from(text), pair.privateKey).toString('base64url'));
}
async function coordinator(value: Awaited<ReturnType<typeof disabled>>, mode = 'valid', timeoutMs = 5000) {
  const g = await grant(value.b);
  const authorization = (claim: Claim): AdmissionRecoveryAuthorization => ({ claim, localAction: 'CANCEL_ADMISSION', registration: cancellationRegistration,
    worker, grantId: g.id, grantVersion: g.version });
  const port = createAdmissionCancellationAdapter({ authOrigin: endpoint, timeoutMs, fetcher: async (url, init) => {
    try {
      const response = await transport(url, init); observed.push({ status: response.status, code: 'transport-response' }); return response;
    } catch (error) {
      observed.push({ status: 0, code: (error as { cause?: { code?: string } }).cause?.code ?? 'transport-error' }); throw error;
    }
  }, assertionFor: async input => {
    assert.ok(Object.isFrozen(input.claim.binding) && Object.isFrozen(input.worker)); return assertion(mode);
  } });
  const deps: Dependencies = { ...deniedDependencies, callerIssuer: value.b.callerIssuer, serviceAudience: value.b.serviceAudience,
    store: value.custody, auth: { ...deniedDependencies.auth, ...port }, authority: { ...deniedDependencies.authority,
      requireRecovery: async (_claim, action) => { assert.equal(action, 'CANCEL_ADMISSION'); },
      admissionRecovery: async claim => authorization(claim) } };
  return { api: new MarketplaceAuth(deps), deps, g, authorization };
}
async function pending(value: Awaited<ReturnType<typeof disabled>>, api: MarketplaceAuth, expectedAuthStatus?: number) {
  const before = await record(value.b);
  const start = observed.length;
  assert.equal(await api.reconcile(value.claim), false);
  if (expectedAuthStatus !== undefined) assert.ok(observed.slice(start).some(item => item.status === expectedAuthStatus && item.code !== 'transport-response'),
    'Actual Auth controller outcome: ' + JSON.stringify(observed.slice(start)));
  if (expectedAuthStatus !== undefined) {
    const authFence = await authDb.client.authAdmissionCancellationFence.findUnique({ where: { namespaceId_attemptComponent: {
      namespaceId: value.b.admission.namespaceId, attemptComponent: value.b.admission.attemptComponent } } });
    assert.equal(!!authFence, expectedAuthStatus === 200);
  }
  const after = await record(value.b);
  assert.equal(after.recovery_pending, true); assert.equal(after.completed_at, null);
  assert.deepEqual(after.binding, before.binding); assert.deepEqual(after.admission, before.admission);
  assert.equal(after.job_id, before.job_id); assert.equal(after.has_ciphertext, false); assert.ok(after.disabled_at && after.deleted_at);
  assert.equal(await value.custody.reserve(value.b), 'FENCED');
  await assert.rejects(value.custody.reserve({ ...value.b, operationId: randomUUID() }));
}

test('restricted BFF LOGIN authenticates directly on separate pooled connections with minimal custody privileges', async () => {
  const p = pool(), clients = await Promise.all([p.connect(), p.connect()]);
  try {
    const pids = new Set<number>();
    for (const client of clients) {
      const identity = await client.query(`SELECT current_user,session_user,pg_backend_pid() AS pid,
        rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls,
        (SELECT count(*)::integer FROM pg_auth_members WHERE member=r.oid) AS memberships,
        (SELECT count(*)::integer FROM pg_class WHERE relowner=r.oid) AS owned_relations,
        (SELECT datdba=r.oid FROM pg_database WHERE datname=current_database()) AS database_owner,
        has_schema_privilege(current_user,'public','CREATE') AS schema_create,
        has_database_privilege(current_user,current_database(),'CREATE') AS database_create,
        has_database_privilege(current_user,current_database(),'TEMP') AS temporary,
        has_table_privilege(current_user,'bff_admission_custody','SELECT') AS custody_read,
        has_table_privilege(current_user,'bff_admission_custody','INSERT') AS broad_insert,
        has_table_privilege(current_user,'bff_admission_custody','UPDATE') AS broad_update,
        has_column_privilege(current_user,'bff_admission_custody','job_id','INSERT') AS insert_job,
        has_column_privilege(current_user,'bff_admission_custody','binding','UPDATE') AS rebind,
        has_column_privilege(current_user,'bff_admission_control','id','UPDATE') AS control_lock,
        has_column_privilege(current_user,'bff_admission_control','enabled','UPDATE') AS control_enable,
        has_sequence_privilege(current_user,'bff_login_unrelated_sequence','USAGE') AS sequence_usage
        FROM pg_roles r WHERE rolname=session_user`);
      const { pid, ...evidence } = identity.rows[0]; pids.add(pid);
      assert.deepEqual(evidence, { current_user: loginRole, session_user: loginRole, rolcanlogin: true,
        rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolinherit: false, rolreplication: false, rolbypassrls: false,
        memberships: 0, owned_relations: 0, database_owner: false, schema_create: false, database_create: false,
        temporary: false, custody_read: true, broad_insert: false, broad_update: false, insert_job: true,
        rebind: false, control_lock: true, control_enable: false, sequence_usage: false });
      assert.deepEqual((await client.query('SELECT current_schemas(false)::text[] AS schemas')).rows[0].schemas, ['pg_catalog', 'public']);
    }
    assert.equal(pids.size, 2, 'Both physical connections must authenticate as the restricted LOGIN');
    const inventory = collectPoolInventory([{ id: 'custody-test', replica: 'bff-joint', kind: 'BFF',
      configuredMax: p.options.max!, observed: readPgPool(p) }]);
    assert.equal(inventory.configuredConnections, 4); assert.equal(inventory.observedConnections, 2);
    assert.deepEqual(inventory.unobservedPools, []); // Only this registered pool, not whole-composition evidence.
  } finally { for (const client of clients) client.release(); }
});

test('restricted BFF LOGIN rejects DDL, ownership changes, role escalation and non-BFF mutations', async () => {
  const p = pool(), client = await p.connect();
  try {
    for (const sql of [
      'CREATE TABLE public.bff_login_forbidden(id integer)',
      'CREATE TEMP TABLE bff_login_forbidden_temp(id integer)',
      'ALTER TABLE bff_admission_custody ADD COLUMN forbidden integer',
      'DROP TABLE bff_admission_custody',
      'ALTER TABLE bff_admission_custody OWNER TO bff_joint_runtime',
      'REASSIGN OWNED BY bff_test_owner TO bff_joint_runtime',
      'SET LOCAL ROLE bff_test_owner',
      'ALTER TABLE bff_admission_custody DISABLE TRIGGER ALL',
      'SELECT * FROM bff_login_unrelated',
      "INSERT INTO bff_login_unrelated VALUES(2,'forbidden')",
      "UPDATE bff_login_unrelated SET value='forbidden' WHERE id=1",
      'DELETE FROM bff_login_unrelated WHERE id=1',
      'TRUNCATE bff_login_unrelated',
      "SELECT nextval('bff_login_unrelated_sequence')",
      "UPDATE bff_admission_custody SET binding='{}'::jsonb WHERE false",
      "UPDATE bff_admission_custody SET job_id=gen_random_uuid() WHERE false",
      'UPDATE bff_admission_control SET enabled=false WHERE id=1',
      'DELETE FROM bff_admission_custody WHERE false',
    ]) {
      await client.query('BEGIN');
      try { await assert.rejects(client.query(sql), (error: NodeJS.ErrnoException) => error.code === '42501', sql); }
      finally { await client.query('ROLLBACK'); }
    }
    assert.deepEqual((await client.query('SELECT current_user,session_user')).rows[0], { current_user: loginRole, session_user: loginRole });
  } finally { client.release(); }
  const badUrl = new URL(loginUrl!); badUrl.password = randomBytes(24).toString('hex');
  const unauthenticated = new Pool({ connectionString: badUrl.href, connectionTimeoutMillis: 1000 });
  try { await assert.rejects(unauthenticated.query('SELECT 1'), (error: NodeJS.ErrnoException) => error.code === '28P01'); }
  finally { await unauthenticated.end(); }
  // This LOGIN is restricted to the BFF test database, not Auth's database.
  const authUrl = new URL(loginUrl!); authUrl.pathname = '/auth_joint_' + nonce;
  const foreign = new Pool({ connectionString: authUrl.href, connectionTimeoutMillis: 1000 });
  try { await assert.rejects(foreign.query('SELECT 1'), (error: NodeJS.ErrnoException) => error.code === '42501'); }
  finally { await foreign.end(); }
  assert.deepEqual((await admin.query('SELECT * FROM bff_login_unrelated')).rows, [{ id: 1, value: 'owner-only-fixture' }]);
});

test('real PostgreSQL custody survives reconnection; disabled/deleted evidence and fences persist atomically', async () => {
  const value = await disabled(), reopened = store();
  assert.equal(await reopened.isCurrentClaim(value.claim), true);
  assert.equal(await reopened.isDisabledForRecovery(value.claim), true);
  assert.equal((await record(value.b)).has_ciphertext, false);
  assert.equal(await reopened.complete(value.claim), false); // Scope/IDs alone do not confirm Auth.
  assert.equal(await reopened.complete(value.claim, { ...confirmation(value.b), contextBinding: 'other' }), false);
  const inherited = Object.assign(Object.create({ status: 'AUTH_ADMISSION_CANCELLED' }), admissionReference(value.b), { unexpected: true });
  assert.equal(await reopened.complete(value.claim, inherited), false);
  const current = await pool().query('SELECT current_user,session_user');
  assert.equal(current.rows[0].current_user, loginRole);
  assert.equal(current.rows[0].session_user, loginRole);
  await assert.rejects(pool().query('DELETE FROM bff_admission_custody'));
  await assert.rejects(pool().query('UPDATE bff_admission_control SET enabled=false WHERE id=1'));
  const permissions = await pool().query(`SELECT
    has_column_privilege(current_user,'bff_admission_control','id','UPDATE') AS lock_permission,
    has_column_privilege(current_user,'bff_admission_control','enabled','UPDATE') AS control_permission,
    has_table_privilege(current_user,'bff_admission_custody','DELETE') AS deletion_permission`);
  assert.deepEqual(permissions.rows[0], { lock_permission: true, control_permission: false, deletion_permission: false });
  await assert.rejects(admin.query('TRUNCATE bff_admission_custody'));
});

test('real disable transaction rollback retains ciphertext and prevents claiming or completing', async () => {
  const value = await prepared();
  await admin.query(`CREATE FUNCTION bff_test_rollback() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test rollback'; END $$;
    CREATE TRIGGER bff_test_rollback AFTER UPDATE ON bff_admission_custody FOR EACH ROW EXECUTE FUNCTION bff_test_rollback()`);
  try { assert.equal(await value.custody.disableAdmission(value.b), 'UNCERTAIN'); }
  finally { await admin.query('DROP TRIGGER bff_test_rollback ON bff_admission_custody; DROP FUNCTION bff_test_rollback()'); }
  const row = await record(value.b); assert.equal(row.disabled_at, null); assert.equal(row.deleted_at, null); assert.equal(row.has_ciphertext, true);
  assert.equal(await value.custody.claimAdmission(value.b), null);
});

test('independent replicas serialize claim acquisition; a superseded lease fence cannot complete', async () => {
  const value = await prepared(); await value.custody.disableAdmission(value.b);
  const claims = await Promise.all([value.custody.claimAdmission(value.b), store().claimAdmission(value.b)]);
  assert.equal(claims.filter(Boolean).length, 1); const winner = claims.find(Boolean)!;
  await admin.query(`UPDATE bff_admission_custody SET lease_fence=lease_fence+1,lease_until=clock_timestamp()+interval '1 minute'
    WHERE caller_issuer=$1 AND context_binding=$2`, [value.b.callerIssuer, value.b.contextBinding]);
  assert.equal(await value.custody.isCurrentClaim(winner), false);
  assert.equal(await value.custody.complete(winner, confirmation(value.b)), false);
  assert.equal((await record(value.b)).recovery_pending, true);
});

test('default restore authority and stale BFF epochs deny writes without inventing an operation', async () => {
  const b = binding(); const denied = new PostgresAdmissionCustody(pool(), budgets);
  await assert.rejects(denied.reserve(b)); assert.equal(await record(b), undefined);
  await assert.rejects(store().reserve({ ...b, bffEpoch: 'stale' })); assert.equal(await record(b), undefined);
});

test('real TLS accepts only the ephemeral trusted CA and correct hostname', async () => {
  const handshake = (name: string, trusted: boolean) => new Promise<void>((done, reject) => {
    const address = socketPath ? { path: socketPath } : { host: '127.0.0.1', port: (server.address() as AddressInfo).port };
    const socket = tlsConnect({ ...address, servername: name,
      ca: trusted ? readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'ca.crt')) : [] }, () => { socket.end(); done(); });
    socket.once('error', reject);
  });
  await handshake('localhost', true);
  await assert.rejects(handshake('wrong.invalid', true), (error: NodeJS.ErrnoException) => error.code === 'ERR_TLS_CERT_ALTNAME_INVALID');
  await assert.rejects(handshake('localhost', false), (error: NodeJS.ErrnoException) =>
    ['SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error.code ?? ''));
});

test('real Auth HTTPS, RS256, grant/replay PostgreSQL and durable BFF completion succeed only for original scope', async () => {
  const value = await disabled(), h = await coordinator(value);
  await authDb.client.$transaction(async (tx: unknown) => grantStore.requireCurrent(admissionReference(value.b), {
    workerIssuer: worker.issuer, workerSubject: worker.subject, serviceAudience: worker.serviceAudience, grantIssuer: worker.grantIssuer,
    grantId: h.g.id, grantVersion: h.g.version, action: 'CANCEL_LOGIN', issuedAtMs: h.g.issuedAt.getTime(), expiresAtMs: h.g.expiresAt.getTime(),
  }, config, tx));
  assert.equal(await h.api.reconcile(value.claim), true, JSON.stringify(observed.slice(-3)));
  const row = await record(value.b); assert.equal(row.recovery_pending, false); assert.ok(row.completed_at);
  assert.equal(row.auth_status, 'AUTH_ADMISSION_CANCELLED'); assert.equal(row.has_ciphertext, false);
  const fence = await authDb.client.authAdmissionCancellationFence.findUnique({ where: { namespaceId_attemptComponent: {
    namespaceId: value.b.admission.namespaceId, attemptComponent: value.b.admission.attemptComponent } } });
  assert.ok(fence); assert.equal(fence.contextBinding, value.b.contextBinding);
  assert.equal(await value.custody.reserve(value.b), 'FENCED');
});

test('real Auth rejects denied/revoked grants, invalid/expired assertions, stale grant versions and admission epochs', async () => {
  for (const mode of ['missing', 'revoked', 'invalid', 'expired', 'grant-version', 'admission-epoch']) {
    const value = await disabled(), h = await coordinator(value, mode);
    if (mode === 'revoked') await grantStore.revoke(h.g.id, h.g.version, config, async () => {}); // Explicit test-only administrative authority.
    const authorize = h.deps.authority.admissionRecovery;
    if (mode === 'missing' || mode === 'grant-version') h.deps.authority.admissionRecovery = async (claim, action) => ({ ...await authorize(claim, action),
      ...(mode === 'missing' ? { grantId: randomUUID() } : { grantVersion: 2 }) });
    if (mode === 'admission-epoch') {
      // A separate persisted original scope with a stale Auth epoch; no mutation
      // of the existing durable reference is permitted.
      const stale = { ...binding(), admission: { ...value.b.admission, epoch: randomUUID(), attemptComponent: randomUUID() } };
      await value.custody.reserve(stale); await value.custody.prepareAdmission(stale); await value.custody.disableAdmission(stale);
      const staleClaim = await value.custody.claimAdmission(stale); assert.ok(staleClaim);
      const staleValue = { custody: value.custody, b: stale, claim: staleClaim };
      const staleCoordinator = await coordinator(staleValue); await pending(staleValue, staleCoordinator.api, 503); continue;
    }
    await pending(value, new MarketplaceAuth(h.deps), ['invalid', 'expired'].includes(mode) ? 401 : 403);
  }
});

test('actual HTTPS response faults leave the real original BFF record pending for each echo field/status', async () => {
  for (const field of ['callerIssuer', 'audience', 'contextBinding', 'namespaceId', 'epoch', 'attemptComponent', 'status']) {
    for (const missing of [false, true]) {
      const value = await disabled(), h = await coordinator(value);
      fault = { mutate(body) { const result = { ...body }; if (missing) delete result[field]; else result[field] = 'other'; return result; } };
      try { await pending(value, h.api, 200); } finally { fault = undefined; }
    }
  }
  for (const injected of [{ mutate: (body: Record<string, unknown>) => ({ ...body, extra: true }) }, { status: 503 },
    { status: 307 }, { raw: '{' }, { raw: 'x'.repeat(4097) }, { disconnect: true }]) {
    const value = await disabled(), h = await coordinator(value); fault = injected;
    try { await pending(value, h.api, 200); } finally { fault = undefined; }
  }
  assert.equal(redirectRequests, 0);
});

test('Auth commit followed by a late HTTPS response times out pending; explicit reconciliation preserves identity', async t => {
  const value = await disabled(), h = await coordinator(value, 'valid', 1000);
  const entered = deferred(), release = deferred(); fault = { entered, release };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const result = h.api.reconcile(value.claim);
    const phase = await Promise.race([entered.promise.then(() => 'entered'), result.then(() => 'early-result')]);
    assert.equal(phase, 'entered', JSON.stringify(observed.slice(-1)));
    const committed = await authDb.client.authAdmissionCancellationFence.findUnique({ where: { namespaceId_attemptComponent: {
      namespaceId: value.b.admission.namespaceId, attemptComponent: value.b.admission.attemptComponent } } });
    assert.ok(committed, 'Auth cancellation must commit before the delayed response is timed out');
    t.mock.timers.tick(1000); assert.equal(await result, false);
    assert.equal((await record(value.b)).recovery_pending, true);
    release.resolve(); fault = undefined;
    const before = await record(value.b);
    assert.equal(await h.api.reconcile(value.claim), true);
    const after = await record(value.b); assert.deepEqual(after.binding, before.binding); assert.deepEqual(after.admission, before.admission);
    assert.equal(after.job_id, before.job_id);
  } finally { release.resolve(); fault = undefined; }
});

test('real restore-gate denial and worker revocation remain pending; user credentials cannot reactivate custody', async () => {
  const value = await disabled(), h = await coordinator(value);
  authGateEnabled = false;
  try { await pending(value, h.api, 503); } finally { authGateEnabled = true; }
  const defaultRuntime = new RecoveryRuntimeService(authDb, new AssertionReplayService(authDb), { value: config }, grantStore, new RecoveryRestoreAuthority());
  await assert.rejects(defaultRuntime.readiness());
  await assert.rejects(value.custody.activate()); await assert.rejects(value.custody.select());
});

test('lost local COMMIT acknowledgement reports pending, retains original rows, and allows idempotent original-scope confirmation', async () => {
  const value = await disabled(), h = await coordinator(value), p = pool();
  const connect = p.connect.bind(p); let armed = true;
  // Real PostgreSQL COMMIT, followed by an injected client acknowledgement loss.
  // The adapter must not pretend the durable write rolled back.
  p.connect = (async () => {
    const client = await connect(); const query = client.query.bind(client);
    client.query = (async (sql: string, values?: unknown[]) => {
      const result = await query(sql, values);
      if (armed && sql === 'COMMIT' && result.command === 'COMMIT') { armed = false; throw Error('Injected lost acknowledgement'); }
      return result;
    }) as typeof client.query;
    return client;
  }) as typeof p.connect;
  const events: string[] = [];
  const uncertain = new PostgresAdmissionCustody(p, budgets, restore, lifecycleFixture(events));
  const authConfirmation = await h.deps.auth.cancelAdmission(value.b, h.authorization(value.claim));
  assert.equal(authConfirmation.status, 'AUTH_ADMISSION_CANCELLED');
  // Invoke the real completion writer directly so the injected COMMIT is the
  // completion transaction, rather than an earlier current-claim check.
  assert.equal(await uncertain.complete(value.claim, authConfirmation), false);
  assert.deepEqual(events.slice(-2), ['precommit', 'uncertain']);
  assert.deepEqual(uncertain.capacity(), { inFlight: 1, quarantined: 1 });
  const row = await record(value.b); assert.ok(row.completed_at); assert.equal(row.job_id, value.claim.jobId);
  assert.equal(await h.api.reconcile(value.claim), true);
  assert.equal((await record(value.b)).job_id, value.claim.jobId);
});

// Callback authority is a synthetic local fixture; SQL and restricted LOGIN are
// real. This is NOT Member 4's independently protected durable fence evidence.
function lifecycleFixture(events: string[], deniedAt?: string, inspect?: (context: CustodyTransactionContext) => void): CustodyTransactionLifecycle {
  return { enterTransaction(context) {
    events.push('enter'); inspect?.(context);
    const check = (name: string) => { events.push(name); if (deniedAt === name) throw Error('Fixture permit expired'); };
    return { afterRowLock() { check('locked'); }, beforeFinalMutation() { check('mutation'); },
      beforeCommit() { check('precommit'); }, settleTransaction(outcome) { events.push(outcome); }, afterCommit() { check('disclosure'); }, uncertain() { events.push('uncertain'); } };
  } };
}

test('direct restricted LOGIN completion exports immutable original claim and acknowledged settlement lifecycle', async () => {
  const value = await disabled(), events: string[] = [];
  const custody = new PostgresAdmissionCustody(pool(), budgets, restore, lifecycleFixture(events, undefined, context => {
    assert.equal(context.operation, 'complete'); assert.deepEqual(context.claim, value.claim);
    assert.ok(Object.isFrozen(context.claim)); assert.ok(Object.isFrozen(context.claim!.binding));
    assert.ok(Object.isFrozen((context.claim!.binding as AdmissionBinding).admission));
  }));
  assert.equal(await custody.complete(value.claim, confirmation(value.b)), true);
  assert.deepEqual(events, ['enter', 'locked', 'locked', 'mutation', 'precommit', 'COMMIT_CONFIRMED', 'disclosure']);
  assert.equal((await record(value.b)).job_id, value.claim.jobId);
});

for (const boundary of ['mutation', 'precommit']) test(`direct restricted LOGIN ${boundary} permit denial rolls back completion under original identity`, async () => {
  const value = await disabled(), events: string[] = [];
  const custody = new PostgresAdmissionCustody(pool(), budgets, restore, lifecycleFixture(events, boundary));
  assert.equal(await custody.complete(value.claim, confirmation(value.b)), false);
  assert.equal(events.at(-1), 'ROLLBACK_CONFIRMED'); assert.ok(!events.includes('COMMIT_CONFIRMED'));
  const row = await record(value.b); assert.equal(row.completed_at, null);
  assert.equal(row.job_id, value.claim.jobId); assert.ok(row.recovery_pending);
  assert.equal(await value.custody.complete(value.claim, confirmation(value.b)), true);
});

test('PostgreSQL lease expiry is rechecked at completion and explicit reacquisition increments the persisted fence', async () => {
  const value = await prepared(), short = new PostgresAdmissionCustody(shared!, { ...budgets, leaseMs: 100 }, restore);
  await short.disableAdmission(value.b); const first = await short.claimAdmission(value.b); assert.ok(first);
  const leased = await record(value.b);
  // Wait for the actual database deadline, not a guessed client sleep/race.
  await admin.query('SELECT pg_sleep_until($1::timestamptz)', [leased.lease_until]);
  assert.equal(await short.isCurrentClaim(first), false);
  assert.equal(await short.complete(first, confirmation(value.b)), false);
  const second = await value.custody.claimAdmission(value.b); assert.ok(second);
  assert.equal(second.jobId, first.jobId); assert.equal(second.fence, first.fence + 1);
  assert.deepEqual(second.binding, first.binding);
});

for (const stage of ['current-claim', 'disabled-evidence']) {
  test(`pre-dispatch ${stage} row wait rechecks lease expiry after locking`, async () => {
    const value = await prepared(), p = pool(), tag = 'row-wait-' + randomUUID();
    p.options.application_name = tag; p.options.query_timeout = 6000;
    const custody = new PostgresAdmissionCustody(p, { ...budgets, leaseMs: 1500, lockMs: 3000, statementMs: 4000, transactionMs: 8000 }, restore);
    const claim = await custody.disableAndClaimAdmission(value.b); assert.ok(claim);
    const h = await coordinator({ ...value, custody, claim });
    const original = await record(value.b), firstCheck = deferred(), continueCheck = deferred();
    if (stage === 'disabled-evidence') {
      const current = custody.isCurrentClaim.bind(custody);
      custody.isCurrentClaim = async input => {
        const valid = await current(input); assert.equal(valid, true);
        firstCheck.resolve(); await continueCheck.promise; return valid;
      };
    }
    let dispatches = 0, completions = 0, checkedResult: boolean | undefined;
    if (stage === 'current-claim') {
      const current = custody.isCurrentClaim.bind(custody);
      custody.isCurrentClaim = async input => { checkedResult = await current(input); return checkedResult; };
    } else {
      const disabled = custody.isDisabledForRecovery.bind(custody);
      custody.isDisabledForRecovery = async input => { checkedResult = await disabled(input); return checkedResult; };
    }
    const cancel = h.deps.auth.cancelAdmission, complete = custody.complete.bind(custody);
    h.deps.auth.cancelAdmission = async (binding, authority) => { dispatches++; return cancel(binding, authority); };
    custody.complete = async (input, confirmation) => { completions++; return complete(input, confirmation); };
    const blocker = await admin.connect(); let recovery: Promise<boolean> | undefined;
    try {
      if (stage === 'disabled-evidence') {
        recovery = h.api.reconcile(claim);
        assert.equal(await Promise.race([firstCheck.promise.then(() => 'checked'), recovery.then(() => 'early')]), 'checked');
      }
      await blocker.query('BEGIN');
      const blocked = await blocker.query(`SELECT pg_backend_pid() AS pid FROM bff_admission_custody
        WHERE caller_issuer=$1 AND context_binding=$2 FOR UPDATE`, [value.b.callerIssuer, value.b.contextBinding]);
      if (!recovery) recovery = h.api.reconcile(claim);
      continueCheck.resolve();
      // Real PostgreSQL lock barrier: prove the SELECT is waiting on this row
      // while the original lease is still valid. No guessed client sleep.
      const end = performance.now() + 2500; let waiting = false;
      while (!waiting && performance.now() < end) {
        const state = await admin.query(`SELECT c.lease_until>clock_timestamp() AS unexpired
          FROM pg_stat_activity a CROSS JOIN bff_admission_custody c
          WHERE a.application_name=$1 AND a.wait_event_type='Lock' AND $2::integer=ANY(pg_blocking_pids(a.pid))
            AND c.caller_issuer=$3 AND c.context_binding=$4`, [tag, blocked.rows[0].pid, value.b.callerIssuer, value.b.contextBinding]);
        if (state.rows.length) { assert.equal(state.rows[0].unexpired, true); waiting = true; }
      }
      assert.equal(waiting, true, 'Recovery must reach the row-lock wait before expiry');
      await admin.query(`SELECT pg_sleep_until(lease_until+interval '1 millisecond') FROM bff_admission_custody
        WHERE caller_issuer=$1 AND context_binding=$2`, [value.b.callerIssuer, value.b.contextBinding]);
      await blocker.query('ROLLBACK');
      assert.equal(await recovery, false);
    } finally {
      continueCheck.resolve(); await blocker.query('ROLLBACK'); blocker.release();
      if (recovery) await recovery;
    }
    assert.equal(checkedResult, false); assert.equal(dispatches, 0); assert.equal(completions, 0);
    const retained = await record(value.b);
    assert.equal(retained.recovery_pending, true); assert.equal(retained.completed_at, null);
    assert.deepEqual(retained.binding, original.binding); assert.deepEqual(retained.admission, original.admission);
    assert.equal(retained.job_id, original.job_id); assert.equal(retained.lease_fence, original.lease_fence);
    assert.equal(retained.has_ciphertext, false); assert.ok(retained.disabled_at && retained.deleted_at);
    assert.equal(await custody.reserve(value.b), 'FENCED');
  });
}

test('retained-record exhaustion and database lock timeouts deny without creating a replacement', async () => {
  const b = binding(); const count = await admin.query('SELECT count(*)::integer AS n FROM bff_admission_custody');
  await admin.query('UPDATE bff_admission_control SET max_records=$1 WHERE id=1', [count.rows[0].n]);
  try { await assert.rejects(store().reserve(b)); assert.equal(await record(b), undefined); }
  finally { await admin.query('UPDATE bff_admission_control SET max_records=500 WHERE id=1'); }
  const blocker = await admin.connect(); await blocker.query('BEGIN');
  await blocker.query('SELECT id FROM bff_admission_control WHERE id=1 FOR UPDATE');
  const custody = store();
  try { await assert.rejects(custody.reserve(b)); assert.equal(custody.capacity().inFlight, 0); }
  finally { await blocker.query('ROLLBACK'); blocker.release(); }
  assert.equal(await record(b), undefined);
});

test('unconfirmed transaction settlement quarantines capacity instead of releasing a timeout slot', async () => {
  const p = pool(); p.options.max = 1;
  const connect = p.connect.bind(p);
  p.connect = (async () => {
    const client = await connect(), query = client.query.bind(client);
    client.query = (async (sql: string, values?: unknown[]) => {
      if (sql === 'ROLLBACK') throw Error('Injected settlement unavailable');
      const result = await query(sql, values);
      if (sql === 'COMMIT') throw Error('Injected acknowledgement loss');
      return result;
    }) as typeof client.query;
    return client;
  }) as typeof p.connect;
  const custody = new PostgresAdmissionCustody(p, { ...budgets, maxInFlight: 1 }, restore), b = binding();
  await assert.rejects(custody.reserve(b)); assert.ok(await record(b));
  assert.deepEqual(custody.capacity(), { inFlight: 1, quarantined: 1 });
  await assert.rejects(custody.reserve({ ...b, operationId: randomUUID() }));
  assert.deepEqual((await record(b)).binding.operationId, b.operationId);
});

test('revocation committed after grant read is rechecked under the real Auth writer lock', async () => {
  const value = await disabled(), h = await coordinator(value), entered = deferred(), release = deferred();
  const read = grantStore.read.bind(grantStore);
  grantStore.read = async (id: string, settings: unknown) => {
    const row = await read(id, settings);
    if (id === h.g.id) { entered.resolve(); await release.promise; }
    return row;
  };
  try {
    const result = pending(value, h.api, 403); await entered.promise;
    await grantStore.revoke(h.g.id, h.g.version, config, async () => {});
    release.resolve(); await result;
  } finally { release.resolve(); grantStore.read = read; }
});

test('independent replacement grant and fresh assertion reconcile the same retained operation after denial', async () => {
  const value = await disabled(), h = await coordinator(value);
  await grantStore.revoke(h.g.id, h.g.version, config, async () => {}); await pending(value, h.api, 403);
  const other = await grant(value.b), before = await record(value.b);
  h.deps.authority.admissionRecovery = async claim => ({ ...h.authorization(claim), grantId: other.id, grantVersion: other.version });
  assert.equal(await new MarketplaceAuth(h.deps).reconcile(value.claim), true);
  const after = await record(value.b);
  assert.deepEqual(after.binding, before.binding); assert.deepEqual(after.admission, before.admission); assert.equal(after.job_id, before.job_id);
});

test('grant/worker/reference mutations during a real custody read wait cannot change the immutable invocation', async () => {
  const value = await disabled(), h = await coordinator(value), entered = deferred(), release = deferred();
  const owned = structuredClone(h.authorization(value.claim));
  h.deps.authority.admissionRecovery = async () => owned;
  const current = value.custody.isCurrentClaim.bind(value.custody);
  value.custody.isCurrentClaim = async claim => { entered.resolve(); await release.promise; return current(claim); };
  const result = new MarketplaceAuth(h.deps).reconcile(value.claim); await entered.promise;
  Object.assign(owned, { grantId: randomUUID(), grantVersion: 2 });
  Object.assign(owned.worker, { issuer: 'urn:test:wrong-worker' });
  Object.assign((owned.claim.binding as AdmissionBinding).admission, { attemptComponent: randomUUID() });
  Object.assign(owned.claim.binding, { operationId: randomUUID() });
  release.resolve(); assert.equal(await result, true);
  const row = await record(value.b); assert.equal(row.binding.operationId, value.b.operationId);
  assert.deepEqual(row.admission, value.b.admission);
  assert.equal(JSON.stringify(row).includes('grantId'), false);
});

test('unknown BFF attempt association still cancels an existing Auth attempt and revokes only its associated session', async () => {
  const value = await disabled(), h = await coordinator(value);
  const clocks = await authDb.client.$queryRaw`SELECT clock_timestamp() AS now`, now = clocks[0].now;
  const future = new Date(now.getTime() + 300000), later = new Date(now.getTime() + 3600000);
  const recoveryDeadline = new Date(now.getTime() + 86400000);
  const accountId = randomUUID(), reservationId = randomUUID(), attemptId = randomUUID(), sessionId = randomUUID();
  await authDb.client.account.create({ data: { id: accountId, email: accountId + '@example.test', emailNormalized: accountId + '@example.test',
    passwordHash: 'synthetic-not-an-authenticating-hash', status: 'ACTIVE', emailVerifiedAt: now } });
  await authDb.client.authAdmissionReservation.create({ data: { id: reservationId, namespaceId,
    attemptComponent: value.b.admission.attemptComponent, callerIssuer: value.b.callerIssuer, audience: 'MARKETPLACE',
    operation: '/internal/v1/auth/login', contextBinding: value.b.contextBinding, authorizationHash: randomBytes(32).toString('hex'),
    state: 'CONSUMED', createdAt: now, consumedAt: now, authorizationExpiresAt: future, issuanceExpiresAt: future,
    recoveryExpiresAt: recoveryDeadline, reconciliationPending: true } });
  await authDb.client.authLoginAttempt.create({ data: { id: attemptId, reservationId, callerIssuer: value.b.callerIssuer,
    audience: 'MARKETPLACE', contextBinding: value.b.contextBinding, state: 'COMMITTED', admittedAt: now,
    issuanceExpiresAt: future, recoveryExpiresAt: recoveryDeadline } });
  await authDb.client.authSession.create({ data: { id: sessionId, accountId, audience: 'MARKETPLACE', loginAttemptId: attemptId,
    authenticatedAt: now, createdAt: now, expiresAt: later } });
  const unrelated = await authDb.client.authSession.create({ data: { accountId, audience: 'MARKETPLACE', authenticatedAt: now, expiresAt: later } });
  assert.equal(await h.api.reconcile(value.claim), true);
  const [attempt, session, other] = await Promise.all([
    authDb.client.authLoginAttempt.findUnique({ where: { id: attemptId } }),
    authDb.client.authSession.findUnique({ where: { id: sessionId } }),
    authDb.client.authSession.findUnique({ where: { id: unrelated.id } }),
  ]);
  assert.equal(attempt.state, 'CANCELLED'); assert.ok(session.revokedAt); assert.equal(other.revokedAt, null);
  assert.equal(Object.hasOwn((await record(value.b)).admission, 'attemptId'), false);
});

test('new internal Auth HTTP client uses native verified TLS and rejects an untrusted CA', async () => {
  const sessionId = randomUUID(); let calls = 0;
  // Transport-only response fixture, separate from the actual Auth cancellation
  // SQL tests above. Never interpreted as deployed session-check authority.
  const fixture = createServer({ key: readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'server.key')),
    cert: readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'server.crt')) + '\n' + readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'ca.crt')) }, async (request, response) => {
    calls++; assert.equal(request.url, '/internal/v1/auth/session/check'); assert.equal(request.headers.authorization, 'Bearer server-assertion');
    response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ status: 'ACTIVE', audience: 'marketplace', sessionId }));
  });
  const socketPath = process.env.BFF_TEST_TLS_SOCKET ? process.env.BFF_TEST_TLS_SOCKET + '-upstream' : undefined;
  if (socketPath) await new Promise<void>(done => fixture.listen(socketPath, done));
  else await new Promise<void>(done => fixture.listen(0, '127.0.0.1', done));
  const origin = socketPath ? 'https://localhost' : `https://127.0.0.1:${(fixture.address() as AddressInfo).port}`;
  const settings = { origin, timeoutMs: 1000, maxInFlight: 1, failureThreshold: 2, cooldownMs: 1000, ...(socketPath ? { disposableSocketPath: socketPath, allowDisposableLoopback: true } : {}) };
  const budget = { signal: new AbortController().signal, assertCurrent() {}, remainingMs: () => 1000 };
  try {
    const clients = createInternalClients({ auth: { ...settings, ca: readFileSync(join(process.env.BFF_TEST_TLS_DIR!, 'ca.crt'), 'utf8') } });
    assert.equal((await clients.call('auth.check', { accessToken: 'fixture-only-access' }, budget, { authorization: 'Bearer server-assertion' })).sessionId, sessionId);
    await assert.rejects(createInternalClients({ auth: { ...settings, ca: 'not-a-trusted-ca' } }).call('auth.check', { accessToken: 'fixture-only-access' }, budget, { authorization: 'Bearer server-assertion' }));
    assert.equal(calls, 1);
  } finally { fixture.closeAllConnections(); await new Promise<void>(done => fixture.close(() => done())); }
});
