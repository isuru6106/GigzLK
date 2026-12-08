import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, type PoolConfig, type PoolClient } from 'pg';
import { ExperimentFence } from '../src/fence.ts';
import { SYNTHETIC_AUDIENCE_POLICY } from './support/registrations.ts';
import { protectedTransaction, Unconfirmed } from '../src/transaction.ts';
// @ts-expect-error Combined-only bridge intentionally has no parallel dependency declarations.
import { loadMemberHooks, inventoryWithMember1 } from '../src/composition.mjs';
// @ts-expect-error Test-only JS owner consumes the exact structural dependency ports.
import { createLifecycleAdapters } from '../src/lifecycle-adapters.mjs';
const config = JSON.parse(process.env.JNP_DISPOSABLE_CONFIG ?? 'null');
if (!config || !/^[a-f0-9]{16}$/.test(config.nonce)) throw Error('Use the container-owning disposable runner');
const marker = JSON.parse(readFileSync(join(config.directory, 'experiment.json'), 'utf8'));
if (marker.experiment !== 'JNP-CANCEL-01' || marker.nonce !== config.nonce) throw Error('Disposable ownership marker mismatch');
const names = ['auth', 'bff', 'revoker', 'provisioner'] as const;
const expected = { auth: 'auth_runtime', bff: 'bff_joint_runtime', revoker: 'auth_revoker', provisioner: 'jnp_provisioning' };
const pools = Object.fromEntries(names.map(name => {
  const c: PoolConfig = config[name];
  if (c.host !== '127.0.0.1' || c.user !== expected[name] || c.database !== `jnp_${name === 'bff' ? 'bff' : 'auth'}_${config.nonce}`) throw Error('Not an owned disposable database');
  return [name, new Pool({ ...c, max: name === 'auth' ? 2 : 1 })];
})) as Record<typeof names[number], Pool>;
const fenceFile = join(config.directory, 'independent-test-authority.sqlite');
let time = 0;
const fence = new ExperimentFence(fenceFile, 'JNP-CANCEL-01', 'epoch1', () => time, true);
after(async () => { fence.close(); await Promise.all(Object.values(pools).map(pool => pool.end())); });
const transaction = (id: string, run: Parameters<typeof protectedTransaction>[0]['run'], acquire: () => Promise<Pick<PoolClient, 'query' | 'release'>> = () => pools.auth.connect()) => {
  return protectedTransaction({ fence, permit: fence.issue({ operationId: id, invocationId: id + '-invocation', ownerFence: 1 }, 'epoch1', 1000),
    settlementMarginMs: 100, phase: { remainingMs: () => 6500 }, acquire, run, now: () => time });
};
async function forbidden(pool: Pool, sql: string, message: RegExp) {
  await assert.rejects(pool.query(sql), (error: unknown) => {
    const e = error as { code?: string; message?: string };
    assert.equal(e.code, '42501'); assert.match(e.message ?? '', message); return true;
  });
}
test('simultaneous directly authenticated LOGIN identities, no ownership/membership/escalation', async () => {
  const clients = await Promise.all(names.map(name => pools[name].connect()));
  try {
    const pids = new Set<number>();
    for (let i = 0; i < names.length; i++) {
      const row = (await clients[i].query(`SELECT current_user,session_user,pg_backend_pid() AS pid,
        r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolreplication,r.rolbypassrls,
        EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS membership,
        EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=r.oid) AS owns_table
        FROM pg_roles r WHERE rolname=current_user`)).rows[0];
      assert.equal(row.current_user, expected[names[i]]); assert.equal(row.session_user, row.current_user);
      for (const flag of ['rolsuper', 'rolcreaterole', 'rolcreatedb', 'rolreplication', 'rolbypassrls', 'membership', 'owns_table']) assert.equal(row[flag], false, flag);
      pids.add(row.pid);
    }
    assert.equal(pids.size, 4);
    console.log('Direct LOGIN identities verified:', names.map(name => expected[name]).join(', '));
  } finally { clients.forEach(client => client.release()); }
});
test('SQLSTATE 42501 proves intended escalation, DDL and cross-role mutation denials', async () => {
  for (const name of names) {
    await forbidden(pools[name], 'SET ROLE jnp_migration_owner', /permission denied to set role/);
    await forbidden(pools[name], 'CREATE ROLE jnp_forbidden_role', /permission denied to create role/);
    await forbidden(pools[name], "SET session_replication_role='replica'", /permission denied to set parameter/);
    await forbidden(pools[name], 'CREATE TABLE public.forbidden_table(id INT)', /permission denied for schema/);
  }
  await forbidden(pools.auth, "UPDATE jnp_fixture_grants SET revoked_at=clock_timestamp()", /permission denied for table/);
  await forbidden(pools.revoker, "INSERT INTO jnp_fixture_grants(id) VALUES('forbidden')", /permission denied for table/);
  await forbidden(pools.provisioner, 'SELECT * FROM jnp_fixture_grants', /permission denied for table/);
  await forbidden(pools.bff, 'DELETE FROM bff_admission_custody', /permission denied for table/);
  await forbidden(pools.bff, 'UPDATE bff_admission_control SET enabled=true', /permission denied for table/);
});
test('separate provisioner can insert fixture grants and independent revoker can revoke', async () => {
  await pools.provisioner.query("INSERT INTO jnp_fixture_grants(id) VALUES('grant1')");
  await pools.revoker.query("UPDATE jnp_fixture_grants SET revoked_at=clock_timestamp() WHERE id='grant1'");
  assert.ok((await pools.auth.query("SELECT revoked_at FROM jnp_fixture_grants WHERE id='grant1'")).rows[0].revoked_at);
});
test('real confirmed COMMIT and real confirmed rollback release only their own fence', async () => {
  await transaction('commit1', async h => {
    const concurrent = new ExperimentFence(fenceFile, 'JNP-CANCEL-01', 'epoch1');
    try { assert.throws(() => concurrent.transition('epoch1', 'epoch2')); } finally { concurrent.close(); }
    h.beforeFinalMutation(); await h.query("INSERT INTO jnp_fixture_operations VALUES('commit1',1)");
  });
  await assert.rejects(transaction('rollback1', async h => { await h.query("INSERT INTO jnp_fixture_operations VALUES('rollback1',1)"); throw Error('rollback requested'); }), Unconfirmed);
  assert.equal((await pools.auth.query("SELECT count(*)::int AS n FROM jnp_fixture_operations WHERE id='rollback1'")).rows[0].n, 0);
  assert.equal(fence.unresolved().length, 0);
});
test('real rollback with lost acknowledgement retains fence until authoritative fixture reconciliation', async () => {
  const real = await pools.auth.connect(); let rollbackConfirmedByFixture = false;
  let entry: InstanceType<typeof Unconfirmed>['entry'] | undefined;
  const wrapped = {
    async query(sql: string, values?: unknown[]) {
      const result = await real.query(sql, values);
      if (sql === 'ROLLBACK') { rollbackConfirmedByFixture = result.command === 'ROLLBACK'; throw Error('synthetic lost rollback ACK'); }
      return result;
    }, release(destroy?: boolean) { real.release(destroy); },
  } as unknown as Pick<PoolClient, 'query' | 'release'>;
  await assert.rejects(transaction('lost-rollback', async h => {
    await h.query("INSERT INTO jnp_fixture_operations VALUES('lost-rollback',1)"); throw Error('rollback requested');
  }, async () => wrapped), error => { assert.ok(error instanceof Unconfirmed); entry = error.entry; return true; });
  assert.equal(fence.unresolved().length, 1); assert.throws(() => fence.transition('epoch1', 'epoch2'));
  await fence.reconcile(entry!, async original => {
    assert.equal(original.operationId, 'lost-rollback'); assert.equal(rollbackConfirmedByFixture, true);
    assert.equal((await pools.auth.query("SELECT count(*)::int AS n FROM jnp_fixture_operations WHERE id='lost-rollback'")).rows[0].n, 0);
    // The trusted fault fixture observed the actual ROLLBACK ACK. Absence alone is NOT proof.
    return { kind: 'ROLLBACK_CONFIRMED', evidenceId: 'fixture-rollback-ack:lost-rollback' };
  });
  assert.equal(fence.unresolved().length, 0);
});
test('real row-lock wait consumes permit; no mutation follows expired post-lock check', async () => {
  const holder = await pools.auth.connect();
  try {
    await holder.query('BEGIN'); await holder.query("SELECT * FROM jnp_fixture_operations WHERE id='commit1' FOR UPDATE");
    const pending = transaction('wait1', async h => {
      await h.query("SELECT * FROM jnp_fixture_operations WHERE id='commit1' FOR UPDATE");
      h.afterRowLock(); h.beforeFinalMutation(); await h.query("UPDATE jnp_fixture_operations SET value=2 WHERE id='commit1'");
    }); // Same inventoried pool, second directly authenticated physical connection.
    const rejection = assert.rejects(pending, Unconfirmed);
    await new Promise(resolve => setTimeout(resolve, 30)); time = 1000; await holder.query('COMMIT'); await rejection;
    assert.equal((await pools.auth.query("SELECT value FROM jnp_fixture_operations WHERE id='commit1'")).rows[0].value, 1);
    assert.equal(fence.unresolved().length, 0);
  } finally { holder.release(); }
});
test('real committed mutation with dropped ACK stays uncertain; authoritative same-operation lookup reconciles', async () => {
  const real = await pools.auth.connect(); let entry: InstanceType<typeof Unconfirmed>['entry'] | undefined;
  const wrapped = {
    async query(sql: string, values?: unknown[]) {
      const result = await real.query(sql, values);
      if (sql === 'COMMIT') throw Error('synthetic lost acknowledgement AFTER real commit');
      return result;
    }, release(destroy?: boolean) { real.release(destroy); },
  } as unknown as Pick<PoolClient, 'query' | 'release'>;
  await assert.rejects(transaction('lost-ack', async h => { await h.query("INSERT INTO jnp_fixture_operations VALUES('lost-ack',1)"); }, async () => wrapped), error => {
    assert.ok(error instanceof Unconfirmed); entry = error.entry; return true;
  });
  time = 15000; assert.equal(fence.unresolved().length, 1); assert.throws(() => fence.transition('epoch1', 'epoch2'));
  await fence.reconcile(entry!, async original => {
    assert.equal(original.operationId, 'lost-ack');
    assert.equal((await pools.auth.query("SELECT value FROM jnp_fixture_operations WHERE id='lost-ack'")).rows[0].value, 1);
    return { kind: 'COMMIT_CONFIRMED', evidenceId: 'fixture-receipt:lost-ack' };
  });
  assert.equal(fence.unresolved().length, 0);
});
test('complete registered runtime pool inventory, configured versus sampled totals', async () => {
  const borrowed = await Promise.all([pools.auth.connect(), pools.auth.connect(), pools.bff.connect(), pools.revoker.connect(), pools.provisioner.connect()]);
  borrowed.forEach(client => client.release());
  const entries = names.map(name => ({ id: name, replica: 'disposable1',
    kind: name === 'bff' ? 'BFF' : name === 'auth' ? 'AUTH' : name === 'revoker' ? 'REVOKER' : 'PROVISIONER', pool: pools[name] }));
  assert.equal(entries.reduce((n, e) => n + Number(e.pool.options.max), 0), 5);
  assert.equal(entries.reduce((n, e) => n + e.pool.totalCount, 0), 5);
  if (config.combined) {
    const inventory = inventoryWithMember1(await loadMemberHooks(), entries);
    assert.equal(inventory.configuredConnections, 5); assert.equal(inventory.observedConnections, 5);
    console.log('Member 1 aggregate inventory:', JSON.stringify(inventory));
  } else console.log('Standalone fixture inventory: 5 configured, 5 observed; bootstrap/migration pools already closed.');
});

async function domainFixture(suffix: string, callbacks: Record<string, unknown> = {}) {
  const hooks = await loadMemberHooks();
  const original = { jobId: `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`, fence: 1,
    binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:bff-service', application: 'MARKETPLACE',
      contextBinding: 'domain-' + suffix, operationId: 'business-' + suffix, bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
      admission: { namespaceId: '00000000-0000-4000-8000-000000000001', epoch: '00000000-0000-4000-8000-000000000002', attemptComponent: '00000000-0000-4000-8000-000000000003' } } };
  const { admission, ...pre } = original.binding;
  await pools.bff.query('INSERT INTO bff_admission_custody(caller_issuer,context_binding,binding,job_id) VALUES($1,$2,$3::jsonb,$4::uuid)',
    [pre.callerIssuer, pre.contextBinding, JSON.stringify(pre), original.jobId]);
  await pools.bff.query('UPDATE bff_admission_custody SET admission=$3::jsonb WHERE caller_issuer=$1 AND context_binding=$2',
    [pre.callerIssuer, pre.contextBinding, JSON.stringify(admission)]);
  await pools.bff.query(`UPDATE bff_admission_custody SET disabled_at=clock_timestamp(),deleted_at=clock_timestamp(),
    lease_fence=1,lease_until=clock_timestamp()+interval '1 minute' WHERE caller_issuer=$1 AND context_binding=$2`, [pre.callerIssuer, pre.contextBinding]);
  const authority = { assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('No operator authority'); }, ...callbacks };
  const owner = createLifecycleAdapters({ ...authority, original, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, fence, epoch: 'epoch1', settlementMarginMs: 100,
    phase: { remainingMs: () => 6500 }, now: () => time });
  const budgets = { acquireMs: 1000, transactionMs: 4000, statementMs: 1000, lockMs: 400, leaseMs: 60000, maxInFlight: 1 };
  const restore = { assertCurrent(epoch: string) { assert.equal(epoch, 'bff-epoch1'); } }; // Explicit synthetic fixture authority.
  const confirmation = { callerIssuer: pre.callerIssuer, audience: 'MARKETPLACE', contextBinding: pre.contextBinding,
    namespaceId: admission.namespaceId, epoch: admission.epoch, attemptComponent: admission.attemptComponent, status: 'AUTH_ADMISSION_CANCELLED' };
  return { hooks, original, owner, budgets, restore, confirmation };
}
test('actual restricted BFF domain uses durable owner hooks for repeated reads and conditional completion', { skip: !config.combined }, async () => {
  const invocations = new Set<string>();
  const f = await domainFixture('101', { assertCurrentAuthority(association: { invocationId: string }) { invocations.add(association.invocationId); } });
  const store = new f.hooks.PostgresAdmissionCustody(pools.bff, f.budgets, f.restore, f.owner.bffPort);
  assert.equal(await store.isCurrentClaim(f.original), true); assert.equal(await store.isCurrentClaim(f.original), true);
  assert.equal(await store.isDisabledForRecovery(f.original), true); assert.equal(await store.complete(f.original, f.confirmation), true);
  assert.equal(invocations.size, 4); assert.equal(fence.unresolved().length, 0); assert.equal(store.capacity().inFlight, 0);
  assert.equal((await pools.bff.query('SELECT recovery_pending FROM bff_admission_custody WHERE context_binding=$1', [f.original.binding.contextBinding])).rows[0].recovery_pending, false);
});
test('actual restricted BFF domain mutation denial confirms rollback and preserves original pending state', { skip: !config.combined }, async () => {
  const f = await domainFixture('102');
  const lifecycle = { enterTransaction(context: unknown) {
    const owner = f.owner.bffPort.enterTransaction(context);
    return { ...owner, beforeFinalMutation() { time += 900; owner.beforeFinalMutation(); } }; // Synthetic elapsed permit wait.
  } };
  const store = new f.hooks.PostgresAdmissionCustody(pools.bff, f.budgets, f.restore, lifecycle);
  assert.equal(await store.complete(f.original, f.confirmation), false);
  assert.equal(fence.unresolved().length, 0); assert.equal(store.capacity().inFlight, 0);
  assert.equal((await pools.bff.query('SELECT recovery_pending FROM bff_admission_custody WHERE context_binding=$1', [f.original.binding.contextBinding])).rows[0].recovery_pending, true);
});
test('actual restricted BFF lost COMMIT ACK holds journal and local capacity until operator reconciliation', { skip: !config.combined }, async () => {
  const proof = Object.freeze({ syntheticOperator: true }); let observedCommit = false;
  const f = await domainFixture('103', { async reconcileAuthority(association: { original: { binding: { contextBinding: string } } }, _entry: unknown, received: unknown) {
    assert.equal(received, proof); assert.equal(observedCommit, true);
    const row = (await pools.bff.query('SELECT completed_at FROM bff_admission_custody WHERE context_binding=$1', [association.original.binding.contextBinding])).rows[0];
    assert.ok(row.completed_at); return { kind: 'COMMIT_CONFIRMED', evidenceId: 'actual-bff-commit-ack:103' };
  } });
  const droppingPool = { options: pools.bff.options, async connect() {
    const client = await pools.bff.connect();
    return { async query(sql: string, values?: unknown[]) { const result = await client.query(sql, values);
      if (sql === 'COMMIT') { observedCommit = result.command === 'COMMIT'; throw Error('synthetic ACK loss after actual BFF commit'); } return result; },
    release(destroy?: boolean) { client.release(destroy); } };
  } };
  const store = new f.hooks.PostgresAdmissionCustody(droppingPool, f.budgets, f.restore, f.owner.bffPort);
  assert.equal(await store.complete(f.original, f.confirmation), false);
  const entry = fence.unresolved()[0]; assert.equal(store.capacity().inFlight, 1); assert.equal(store.capacity().quarantined, 1);
  time += 15000; assert.throws(() => fence.transition('epoch1', 'epoch2'));
  await f.owner.reconcileRetained(entry, proof); assert.equal(fence.unresolved().length, 0);
  // #294 intentionally has no local quarantine-release API. Do not mutate private counters.
  assert.equal(store.capacity().inFlight, 1); assert.equal(store.capacity().quarantined, 1);
});
test('real BFF newer lease cannot cross an uncertain stage; only exact historical reconciliation permits next progress', { skip: !config.combined }, async () => {
  const proof = Object.freeze({ originalOperator: true }); let acknowledged = false;
  const f = await domainFixture('104', { async reconcileAuthority(association: { ownerFence: number }, _entry: unknown, received: unknown) {
    assert.equal(received, proof); assert.equal(acknowledged, true); assert.equal(association.ownerFence, 1);
    return { kind: 'COMMIT_CONFIRMED', evidenceId: 'old-read-commit:104' };
  } });
  const droppingPool = { options: pools.bff.options, async connect() {
    const client = await pools.bff.connect();
    return { async query(sql: string, values?: unknown[]) { const result = await client.query(sql, values);
      if (sql === 'COMMIT') { acknowledged = result.command === 'COMMIT'; throw Error('synthetic lost read-COMMIT ACK'); } return result; },
    release(destroy?: boolean) { client.release(destroy); } };
  } };
  const oldStore = new f.hooks.PostgresAdmissionCustody(droppingPool, f.budgets, f.restore, f.owner.bffPort);
  assert.equal(await oldStore.isCurrentClaim(f.original), false);
  const entry = fence.unresolved()[0], historical = fence.entryContext(entry);
  await pools.bff.query("UPDATE bff_admission_custody SET lease_fence=2,lease_until=clock_timestamp()+interval '1 minute' WHERE context_binding=$1", [f.original.binding.contextBinding]);
  const renewed = { ...f.original, fence: 2 };
  const owner = createLifecycleAdapters({ original: renewed, audiencePolicy: SYNTHETIC_AUDIENCE_POLICY, fence, epoch: 'epoch1',
    settlementMarginMs: 100, phase: { remainingMs: () => 6500 }, now: () => time,
    assertCurrentAuthority() {}, assertDisclosureAuthority() {}, async reconcileAuthority() { throw Error('new lease is not original ownership'); } });
  assert.equal(owner.businessKey, f.owner.businessKey);
  const nextStore = new f.hooks.PostgresAdmissionCustody(pools.bff, f.budgets, f.restore, owner.bffPort);
  assert.equal(await nextStore.complete(renewed, f.confirmation), false);
  await assert.rejects(owner.reconcileRetained(entry, proof)); assert.deepEqual(fence.entryContext(entry), historical);
  assert.equal(oldStore.capacity().quarantined, 1); assert.equal(fence.unresolved().length, 1);
  await f.owner.reconcileRetained(entry, proof);
  assert.equal(await nextStore.isCurrentClaim(renewed), true); assert.equal(await nextStore.complete(renewed, f.confirmation), true);
  assert.deepEqual(fence.entryContext(entry), historical); assert.equal(fence.unresolved().length, 0);
});
