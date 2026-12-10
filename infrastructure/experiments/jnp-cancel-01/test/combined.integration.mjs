import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { DatabaseSync } from 'node:sqlite';
import { ExperimentFence } from '../src/fence.ts';
import { loadMemberHooks, createExperimentInvocation, inventoryWithMember1 } from '../src/composition.mjs';
import { SYNTHETIC_AUDIENCE_POLICY } from './support/registrations.ts';

const c = JSON.parse(process.env.JNP_DISPOSABLE_CONFIG ?? 'null');
if (!c?.domain || !/^[a-f0-9]{16}$/.test(c.nonce)) throw Error('Use the owned combined runner');
const marker = JSON.parse(readFileSync(join(c.directory, 'experiment.json'), 'utf8'));
if (marker.experiment !== 'JNP-CANCEL-01' || marker.nonce !== c.nonce) throw Error('Owned resource marker mismatch');
for (const [kind, role] of Object.entries({ auth: 'auth_runtime', bff: 'bff_joint_runtime', revoker: 'auth_revoker', provisioner: 'jnp_provisioning' })) {
  if (c[kind].host !== '127.0.0.1' || c[kind].user !== role || c[kind].database !== `jnp_${kind === 'bff' ? 'bff' : 'auth'}_${c.nonce}`) throw Error('Not a disposable resource');
}
const hooks = await loadMemberHooks();
const requireAuth = createRequire(new URL('../../../../services/auth/package.json', import.meta.url));
const { PrismaClient } = requireAuth('./dist/generated/prisma/client.js');
const { PrismaPg } = requireAuth('@prisma/adapter-pg');
const { RecoveryRuntimeService } = requireAuth('./dist/recovery-runtime/recovery-runtime.service.js');
const { RecoveryGrantStore, RecoveryRestoreAuthority } = requireAuth('./dist/recovery-runtime/recovery-store.js');
const { AssertionReplayService } = requireAuth('./dist/service-auth/assertion-replay.service.js');
const { parseRecoveryConfig } = requireAuth('./dist/recovery-runtime/recovery-config.js');
const { DatabaseService } = requireAuth('./dist/database.service.js');
const { RecoveryDomainAttachmentFactory } = requireAuth('./dist/recovery-runtime/recovery-domain-attachment.js');
const previousDatabase = process.env.DATABASE_URL;
let db;
try {
  const url = new URL('postgresql://127.0.0.1:' + c.auth.port + '/' + c.auth.database);
  url.username = c.auth.user; url.password = c.auth.password; process.env.DATABASE_URL = url.href;
  db = new DatabaseService();
} finally { if (previousDatabase === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previousDatabase; }
const discovery = db.pool, driverPool = discovery;
const bffPool = new Pool({ ...c.bff, max: 1 });
const revoker = new hooks.RecoveryDriverPool({ ...c.revoker, max: 1 });
const provisioner = new Pool({ ...c.provisioner, max: 1 });
const pools = [discovery, bffPool, revoker, provisioner];
for (const pool of pools) pool.on('error', () => {});
const revokerDb = { client: new PrismaClient({ adapter: new PrismaPg(revoker, { disposeExternalPool: false }) }) };
after(async () => { await Promise.all([db.onModuleDestroy(), revokerDb.client.$disconnect()]); await Promise.all(pools.filter(pool => pool !== discovery).map(pool => pool.end())); });
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 }); // Synthetic identity, real signing/verification.
const registration = { ...SYNTHETIC_AUDIENCE_POLICY.recoveryWorker.registrations[0],
  keys: [{ kid: 'disposable-driver', pem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() }] };
const config = parseRecoveryConfig({ restoreEpoch: c.domain.restoreEpoch, registrations: [registration], budgets: {
  bodyBytes: 4096, overallMs: 6500, maxWaitMs: 250, transactionMs: 1500, statementMs: 750, lockMs: 250,
  maxInFlight: 1, maxGrantAgeMs: 30000, fenceGlobal: 1000, fencePerCaller: 100 } });
const path = '/internal/v1/auth/login/admissions/cancel';
function serviceProof() {
  const now = Math.floor(Date.now() / 1000), encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = encode({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'disposable-driver' }) + '.' +
    encode({ iss: registration.issuer, sub: registration.subject, aud: registration.audience, jti: randomUUID().replaceAll('-', ''), iat: now, exp: now + 30 });
  return input + '.' + sign('sha256', Buffer.from(input), keys.privateKey).toString('base64url');
}
const fenceCount = record => db.client.authAdmissionCancellationFence.count({ where: { namespaceId: record.namespaceId, attemptComponent: record.attemptComponent } });
async function scenario(index, mode = 'success', shared) {
  const record = c.domain.records[index], state = { time: 0, committed: false, disclosed: 0, disclosureRevoked: false,
    reconciled: 0, commitEntry: null, commitConfigExpiry: false, lastMutation: false };
  const events = [];
  const fence = shared ?? new ExperimentFence(join(c.directory, `joint-${index}.sqlite`), 'JNP-CANCEL-01', config.restoreEpoch, () => state.time, true);
  await provisioner.query(`INSERT INTO "AuthRecoveryWorkerGrant"(id,version,"workerIssuer","workerSubject","serviceAudience","grantIssuer","callerIssuer","contextBinding",
    "namespaceId","admissionEpoch","attemptComponent","restoreEpoch","issuedAt","expiresAt")
    VALUES($1,1,'urn:test:worker','worker1','urn:test:recovery','urn:test:grant-owner','urn:test:bff',$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+interval '1 minute')`,
  [record.grantId, record.contextBinding, record.namespaceId, record.epoch, record.attemptComponent, record.restoreEpoch]);
  const claim = { jobId: record.jobId, fence: 1, binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:bff-service', application: 'MARKETPLACE',
    contextBinding: record.contextBinding, operationId: record.operationId, bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
    admission: { namespaceId: record.namespaceId, epoch: record.epoch, attemptComponent: record.attemptComponent } } };
  const { admission, ...pre } = claim.binding;
  await bffPool.query('INSERT INTO bff_admission_custody(caller_issuer,context_binding,binding,job_id) VALUES($1,$2,$3::jsonb,$4)', [pre.callerIssuer, pre.contextBinding, JSON.stringify(pre), claim.jobId]);
  await bffPool.query('UPDATE bff_admission_custody SET admission=$3::jsonb WHERE caller_issuer=$1 AND context_binding=$2', [pre.callerIssuer, pre.contextBinding, JSON.stringify(admission)]);
  await bffPool.query(`UPDATE bff_admission_custody SET disabled_at=clock_timestamp(),deleted_at=clock_timestamp(),lease_fence=1,
    lease_until=clock_timestamp()+interval '1 minute' WHERE context_binding=$1`, [pre.contextBinding]);
  const proof = Object.freeze({ freshFixtureOperator: randomUUID() });
  const authority = { assertCurrentAuthority(association) {
    assert.equal(association.original.binding.contextBinding, record.contextBinding); events.push('CHECK:' + association.domain);
  }, assertDisclosureAuthority(association) {
    if (association.domain === 'AUTH') { state.disclosed++; if (state.disclosureRevoked || mode === 'deny-disclosure') throw Error('Synthetic revoked disclosure'); }
  }, async reconcileAuthority(association, entry, received) {
    assert.equal(received, proof); assert.equal(association.original.binding.contextBinding, record.contextBinding);
    assert.equal(entry.ownerFence, 1); assert.equal(state.committed, true); // Fault fixture saw real COMMIT ACK before dropping it.
    assert.equal(await fenceCount(record), 1);
    assert.ok((await db.client.authSession.findUnique({ where: { id: record.session } })).revokedAt);
    state.reconciled++;
    return { kind: 'COMMIT_CONFIRMED', evidenceId: 'fixture-pg-receipt:' + record.grantId };
  } };
  let heldResolve, reachedResolve;
  const held = new Promise(resolve => { heldResolve = resolve; }), reached = new Promise(resolve => { reachedResolve = resolve; });
  const wrappedPool = new Proxy(driverPool, { get(target, property) {
    if (property === 'connect') return async () => {
      const client = await target.connect();
      return new Proxy(client, { get(connection, key) {
        if (key === 'query') return async (query, values) => {
          const sql = typeof query === 'string' ? query : query.text, command = sql.trim().replace(/;\s*$/, '').toUpperCase();
          if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(command)) events.push('SQL:' + command);
          const result = await connection.query(query, values);
          if (/UPDATE[\s\S]*"AuthAdmissionReservation"/i.test(sql)) state.lastMutation = true;
          if (mode === 'expire-commit' && state.lastMutation && /SELECT set_config\('statement_timeout'/i.test(sql)) {
            state.time = 900; state.commitConfigExpiry = true; // Synthetic expiry at actual COMMIT configuration wait.
          }
          if (command === 'COMMIT' && result.command === 'COMMIT') {
            state.committed = true;
            state.commitEntry = fence.unresolved().find(entry => fence.entryContext(entry)?.domain === 'AUTH');
            if (mode === 'late-commit') state.time = 1001;
            if (mode === 'pending-ack') { reachedResolve(); await held; }
            if (mode === 'lost-ack') throw Error('Synthetic ACK loss AFTER actual Auth COMMIT');
          }
          return result;
        };
        if (key === 'release') return (...args) => { events.push('CLIENT:RELEASE'); return connection.release(...args); };
        const value = Reflect.get(connection, key, connection); return typeof value === 'function' ? value.bind(connection) : value;
      } });
    };
    const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  const invocation = createExperimentInvocation({ experiment: 'JNP-CANCEL-01', disposableVerification: true, activation: false,
    fence, epoch: config.restoreEpoch, settlementMarginMs: 100, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, claim, now: () => state.time }, hooks);
  const restore = { assertCurrent(epoch) { fence.assertCurrentEpoch(epoch); } }; // Test authority, never production DI.
  const runtime = new RecoveryRuntimeService(db, new AssertionReplayService(db), { value: config }, new RecoveryGrantStore(db), restore);
  const bffBudgets = { acquireMs: 1000, transactionMs: 4000, statementMs: 1000, lockMs: 400, leaseMs: 60000, maxInFlight: 1 };
  const bffRestore = { assertCurrent(epoch) { assert.equal(epoch, 'bff-epoch1'); fence.assertCurrentEpoch(config.restoreEpoch); } };
  let attached, backendError;
  const reference = { callerIssuer: 'urn:test:bff', audience: 'MARKETPLACE', contextBinding: record.contextBinding,
    namespaceId: record.namespaceId, epoch: record.epoch, attemptComponent: record.attemptComponent };
  const dispatch = attachment => runtime.execute('POST', path, ['Authorization', 'Bearer ' + serviceProof()],
    Buffer.from(JSON.stringify({ grantId: record.grantId, grantVersion: 1, reference })), attachment);
  const run = async () => {
    await invocation.coordinator.preflight(async phase => {
      const owner = invocation.lifecycleAdapters(phase, authority), store = new hooks.PostgresAdmissionCustody(bffPool, bffBudgets, bffRestore, owner.bffPort);
      assert.equal(await store.isCurrentClaim(claim), true); assert.equal(await store.isDisabledForRecovery(claim), true);
    });
    const confirmation = await invocation.coordinator.exchange(async receiver => {
      receiver.requestBodyReceived(); const phase = receiver.applicationStarted();
      // Fault wrapper borrows the exact service-owned pool; never a new driver pool.
      const domainDatabase = new Proxy(db, { get(target, key) { return key === 'pool' ? wrappedPool : Reflect.get(target, key); } });
      const factory = new RecoveryDomainAttachmentFactory(domainDatabase, { value: config });
      attached = invocation.sharedAuthAttachment(phase, factory, { expectedRole: 'auth_runtime', expectedDatabase: c.auth.database }, authority);
      let result;
      try { result = await dispatch(attached.attachment); } catch (error) { backendError = error; throw error; }
      receiver.applicationFinished(); assert.deepEqual(result, { ...reference, status: 'AUTH_ADMISSION_CANCELLED' }); return result;
    }); // Synthetic in-process transport/receiver instrumentation; real proof, DB/domain/fence execution.
    return invocation.coordinator.complete(async phase => {
      const owner = invocation.lifecycleAdapters(phase, authority), store = new hooks.PostgresAdmissionCustody(bffPool, bffBudgets, bffRestore, owner.bffPort);
      return store.complete(claim, confirmation);
    });
  };
  return { record, state, events, fence, proof, invocation, runtime, restore, run, dispatch, reached, release: () => heldResolve(),
    get bridge() { return attached; }, get backendError() { return backendError; },
    async pendingBff() { return (await bffPool.query('SELECT recovery_pending FROM bff_admission_custody WHERE context_binding=$1', [record.contextBinding])).rows[0].recovery_pending; },
    close() { heldResolve(); invocation.coordinator.failClosed(); if (!shared) fence.close(); } };
}
test('combined restricted BFF -> real Auth SQL driver/fence -> exact conditional BFF completion', async () => {
  const f = await scenario(0);
  try {
    assert.equal(await f.run(), true); assert.equal(f.state.disclosed, 1); assert.equal(f.state.committed, true);
    assert.equal(await f.pendingBff(), false); assert.equal(await fenceCount(f.record), 1);
    assert.ok((await db.client.authSession.findUnique({ where: { id: f.record.session } })).revokedAt);
    const at = f.events.indexOf('SQL:COMMIT'); assert.equal(f.events[at - 1], 'CHECK:AUTH');
    assert.equal(f.bridge.invocations()[0].executor.status().outcome, 'COMMIT_CONFIRMED'); assert.equal(f.fence.unresolved().length, 0);
    assert.equal(f.invocation.domainAttachmentReady, false);
  } finally { f.close(); }
});
// Sequential fixture-only prototype interception holds the REAL asynchronous
// disconnect after its native cleanup. Always restored; no production hook/wiring.
for (const [index, change] of [[9, 'expired'], [10, 'revoked']]) {
  test(`combined post-cleanup disclosure barrier denies ${change} owner without rewriting acknowledged commit`, async () => {
    const f = await scenario(index), originalDisconnect = PrismaClient.prototype.$disconnect;
    let reached, release, responseSettled = false;
    const entered = new Promise(resolve => { reached = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    PrismaClient.prototype.$disconnect = async function () {
      await originalDisconnect.call(this);
      // Only the one-shot driver Prisma wrapper is intercepted. Discovery and
      // revoker clients are independently owned and must not be held by this test.
      if (this !== db.client && this !== revokerDb.client) { reached(); await held; }
    };
    const pending = f.run().then(value => { responseSettled = true; return { value }; },
      error => { responseSettled = true; return { error }; });
    const readJournal = () => {
      const journal = new DatabaseSync(join(c.directory, `joint-${index}.sqlite`), { readOnly: true });
      try { return journal.prepare('SELECT operationId,invocationId,ownerFence,permitId,state,outcome,evidenceId FROM entries WHERE permitId=?').get(f.state.commitEntry.permitId); }
      finally { journal.close(); }
    };
    try {
      assert.equal(await Promise.race([entered.then(() => 'cleanup'), pending.then(() => 'early-result')]), 'cleanup');
      const { executor, binding } = f.bridge.invocations()[0], entry = f.state.commitEntry;
      assert.ok(entry); assert.equal(executor.status().outcome, 'COMMIT_CONFIRMED');
      assert.equal(f.state.disclosed, 0); assert.equal(responseSettled, false);
      assert.equal(f.events.includes('CLIENT:RELEASE'), false); assert.equal(await f.pendingBff(), true);
      const acknowledged = readJournal(), historical = f.fence.entryContext(entry);
      assert.equal(acknowledged.state, 'SETTLED'); assert.equal(acknowledged.outcome, 'COMMIT_CONFIRMED');
      assert.equal(f.fence.unresolved().length, 0); // A known ACK is not uncertain DB work.
      if (change === 'expired') f.state.time = 1001;
      else f.state.disclosureRevoked = true; // Independent synthetic disclosure authority.
      release();
      const result = await pending;
      assert.ok(result.error); assert.equal(result.value, undefined);
      assert.equal(f.backendError.getStatus(), 503); assert.equal(f.backendError.getResponse().code, 'AUTH_UNAVAILABLE');
      assert.equal(executor.status().outcome, 'COMMIT_CONFIRMED'); assert.equal(executor.status().pending, 0);
      assert.equal(f.state.disclosed, change === 'expired' ? 0 : 1);
      assert.equal(f.events.includes('CLIENT:RELEASE'), true);
      assert.equal(await f.pendingBff(), true); assert.equal(await fenceCount(f.record), 1);
      assert.ok((await db.client.authSession.findUnique({ where: { id: f.record.session } })).revokedAt);
      assert.deepEqual(readJournal(), acknowledged); assert.deepEqual(f.fence.entryContext(entry), historical);
      assert.equal(f.events.filter(event => event === 'SQL:COMMIT').length, 1);
      assert.equal(f.events.includes('SQL:ROLLBACK'), false); assert.equal(f.bridge.invocations().length, 1);
      assert.equal(f.state.reconciled, 0); assert.equal(f.invocation.domainAttachmentReady, false);
      await assert.rejects(executor.run(async () => {}, { maxWait: 1, timeout: 1 }));
      await assert.rejects(binding.lifecycle.reconcileTransaction(f.proof)); // Settled commit is not uncertain.
      assert.equal(f.state.reconciled, 0); assert.deepEqual(readJournal(), acknowledged);
      // The separate lost-ACK test retains unresolved guard/capacity UNTIL fresh
      // exact-ticket reconciliation. Here only disclosure is unconfirmed at BFF.
    } finally {
      release(); await pending; PrismaClient.prototype.$disconnect = originalDisconnect; f.close();
    }
  });
}
test('actual pre-SQL-COMMIT budget expiry rejects submission and confirms real rollback', async () => {
  const f = await scenario(1, 'expire-commit');
  try {
    await assert.rejects(f.run()); assert.equal(f.state.commitConfigExpiry, true); assert.equal(f.events.includes('SQL:COMMIT'), false);
    assert.ok(f.events.includes('SQL:ROLLBACK')); assert.equal(await fenceCount(f.record), 0); assert.equal(await f.pendingBff(), true);
    assert.equal(f.bridge.invocations()[0].executor.status().outcome, 'ROLLBACK_CONFIRMED'); assert.equal(f.fence.unresolved().length, 0);
    assert.equal((await db.client.authSession.findUnique({ where: { id: f.record.session } })).revokedAt, null);
  } finally { f.close(); }
});
test('lost actual Auth COMMIT ACK retains durable fence and receiver capacity through explicit reconciliation', async () => {
  const f = await scenario(2, 'lost-ack');
  try {
    await assert.rejects(f.run()); assert.equal(f.state.committed, true); assert.equal(f.state.disclosed, 0); assert.equal(await f.pendingBff(), true);
    const { executor, binding } = f.bridge.invocations()[0]; assert.equal(executor.status().outcome, 'UNCONFIRMED');
    assert.equal(f.fence.unresolved().length, 1); assert.throws(() => f.fence.transition(config.restoreEpoch, randomUUID()));
    await assert.rejects(f.dispatch(f.bridge.attachment)); assert.equal(f.bridge.invocations().length, 1);
    await assert.rejects(binding.lifecycle.reconcileTransaction({ wrongOperator: true }));
    await binding.lifecycle.reconcileTransaction(f.proof); assert.equal(f.fence.unresolved().length, 0);
    await assert.rejects(f.dispatch(f.bridge.attachment)); assert.equal(f.bridge.invocations().length, 1); // No automatic local quarantine reset.
    assert.equal(await f.pendingBff(), true);
  } finally { f.close(); }
});
test('known late Auth COMMIT stays committed without disclosing success or completing BFF', async () => {
  const f = await scenario(3, 'late-commit');
  try {
    await assert.rejects(f.run()); assert.equal(f.state.committed, true); assert.equal(f.state.disclosed, 0);
    assert.equal(f.bridge.invocations()[0].executor.status().outcome, 'COMMIT_CONFIRMED'); assert.equal(f.fence.unresolved().length, 0);
    assert.equal(await f.pendingBff(), true); assert.ok(!f.events.includes('SQL:ROLLBACK'));
  } finally { f.close(); }
});
test('independently denied disclosure cannot relabel acknowledged Auth COMMIT as rollback', async () => {
  const f = await scenario(4, 'deny-disclosure');
  try {
    await assert.rejects(f.run()); assert.equal(f.state.disclosed, 1); assert.equal(f.state.committed, true);
    assert.equal(f.bridge.invocations()[0].executor.status().outcome, 'COMMIT_CONFIRMED'); assert.equal(f.fence.unresolved().length, 0);
    assert.equal(await f.pendingBff(), true); assert.ok(!f.events.includes('SQL:ROLLBACK'));
  } finally { f.close(); }
});
test('independent restricted revoker denial survives the attached SQL-driver path', async () => {
  const f = await scenario(5);
  try {
    // Existing control-first administrative primitive; synthetic operator permission,
    // directly authenticated revoker connection, no runtime revocation grant.
    await new RecoveryGrantStore(revokerDb).revoke(f.record.grantId, 1, config, async () => {});
    // 062aee6 retains projection of attached failures (including permission denial)
    // to AUTH_UNAVAILABLE. Review this classification separately; no write is authorized.
    await assert.rejects(f.run()); assert.equal(f.backendError.getStatus(), 503);
    assert.equal(await fenceCount(f.record), 0); assert.equal(await f.pendingBff(), true); assert.equal(f.fence.unresolved().length, 0);
    const deniedRuntime = new RecoveryRuntimeService(db, new AssertionReplayService(db), { value: config }, new RecoveryGrantStore(db), new RecoveryRestoreAuthority());
    await assert.rejects(deniedRuntime.execute('POST', path, [], Buffer.from('{}')));
  } finally { f.close(); }
});
test('pending actual COMMIT ACK holds entry until acknowledgement, then late settlement remains accurate', async () => {
  const f = await scenario(6, 'pending-ack');
  const pending = f.run().then(value => ({ value }), error => ({ error }));
  try {
    assert.equal(await Promise.race([f.reached.then(() => 'barrier'), pending.then(() => 'early-result')]), 'barrier');
    const executor = f.bridge.invocations()[0].executor; assert.equal(executor.status().outcome, 'UNCONFIRMED'); assert.ok(executor.status().pending > 0);
    assert.equal(f.fence.unresolved().length, 1); assert.throws(() => f.fence.transition(config.restoreEpoch, randomUUID()));
    await assert.rejects(executor.run(async () => {}, { maxWait: 1, timeout: 1 }));
    f.state.time = 1001; f.release(); assert.ok((await pending).error);
    assert.equal(executor.status().outcome, 'COMMIT_CONFIRMED'); assert.equal(f.fence.unresolved().length, 0); assert.equal(await f.pendingBff(), true);
  } finally { f.release(); await pending; f.close(); }
});
test('two combined invocations share the restricted driver pool and fence without sharing ownership', async () => {
  const fence = new ExperimentFence(join(c.directory, 'joint-shared.sqlite'), 'JNP-CANCEL-01', config.restoreEpoch, () => 0, true);
  const a = await scenario(7, 'success', fence), b = await scenario(8, 'success', fence);
  try {
    assert.deepEqual(await Promise.all([a.run(), b.run()]), [true, true]);
    const one = a.bridge.invocations()[0].executor.lifecycle.context, two = b.bridge.invocations()[0].executor.lifecycle.context;
    assert.notEqual(one.invocationId, two.invocationId); assert.notEqual(one.operationId, two.operationId); assert.equal(fence.unresolved().length, 0);
    const inventory = inventoryWithMember1(hooks, [
      { id: 'auth-shared', replica: 'joint', kind: 'AUTH', pool: discovery },
      { id: 'custody', replica: 'joint', kind: 'BFF', pool: bffPool }, { id: 'revoker', replica: 'joint', kind: 'REVOKER', pool: revoker },
      { id: 'provisioner', replica: 'joint', kind: 'PROVISIONER', pool: provisioner },
    ]);
    assert.equal(inventory.configuredConnections, 8); assert.equal(inventory.unobservedPools.length, 0);
    console.log('Combined aggregate pool inventory:', JSON.stringify(inventory));
  } finally { a.close(); b.close(); fence.close(); }
});
