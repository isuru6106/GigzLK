// E6: called ONLY by the container-owning disposable PostgreSQL harness.
// No external URL, CLI provisioning mode or production accepting authority.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');

module.exports = async function restrictedRoleChecks(context) {
  const { pool, database, url, check, rejected, fixture, fenceBinding, config, serviceProof, path } = context;
  const { DatabaseService } = require('../dist/database.service.js');
  const { RecoveryRuntimeService } = require('../dist/recovery-runtime/recovery-runtime.service.js');
  const { RecoveryGrantStore, RecoveryRestoreAuthority } = require('../dist/recovery-runtime/recovery-store.js');
  const { AssertionReplayService } = require('../dist/service-auth/assertion-replay.service.js');
  const { lockAdmissionControl } = require('../dist/sessions/auth-admission-lock.js');
  const roles = ['runtime', 'admin'].map(label => `e6_${label}_${randomBytes(8).toString('hex')}`);
  const rolePools = [], roleDbs = [];
  const registration = config.registrations[0];
  let protectedEpoch = config.restoreEpoch;
  const restore = { assertCurrent(epoch) {
    if (epoch !== protectedEpoch) throw require('../dist/sessions/auth-admission-lock.js').admissionUnavailable();
  } };
  const makeRuntime = (db, gate = restore) => new RecoveryRuntimeService(db, new AssertionReplayService(db),
    { value: config }, new RecoveryGrantStore(db), gate);
  const dispatch = (record, runtime, version = record.grant.version) => runtime.execute('POST', path,
    ['Authorization', 'Bearer ' + serviceProof()], Buffer.from(JSON.stringify({
      grantId: record.grant.id, grantVersion: version, reference: record.binding,
    })));
  async function grant(binding = null, overrides = {}) {
    binding ??= await fenceBinding();
    const grant = await database.client.authRecoveryWorkerGrant.create({ data: {
      id: randomUUID(), version: 1, workerIssuer: registration.issuer, workerSubject: registration.subject,
      serviceAudience: registration.audience, grantIssuer: registration.grantIssuer,
      callerIssuer: binding.callerIssuer, contextBinding: binding.contextBinding,
      namespaceId: binding.namespaceId, admissionEpoch: binding.epoch, attemptComponent: binding.attemptComponent,
      restoreEpoch: config.restoreEpoch, issuedAt: new Date(Date.now() - 100), expiresAt: new Date(Date.now() + 60000),
      ...overrides,
    } });
    return { binding, grant };
  }
  async function committedRecord() {
    const client = await pool.connect();
    let f;
    try { await client.query('BEGIN'); f = await fixture(client, { withoutFamily: true }); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    const r = await database.client.authAdmissionReservation.findUnique({ where: { id: f.reservation }, include: { namespace: true } });
    return { ...await grant({ callerIssuer: r.callerIssuer, audience: 'MARKETPLACE', contextBinding: r.contextBinding,
      namespaceId: r.namespaceId, epoch: r.namespace.epoch, attemptComponent: r.attemptComponent }), fixture: f };
  }
  const fenceCount = r => database.client.authAdmissionCancellationFence.count({ where: {
    namespaceId: r.binding.namespaceId, attemptComponent: r.binding.attemptComponent,
  } });
  async function probe(rolePool, run) {
    const c = await rolePool.connect();
    try { await c.query('BEGIN'); await run(c); await c.query('ROLLBACK'); }
    catch (error) { await c.query('ROLLBACK'); throw error; }
    finally { c.release(); }
  }
  async function waitForBlock(holderPid) {
    const until = Date.now() + 450;
    while (Date.now() < until) {
      const rows = (await pool.query(`SELECT pid FROM pg_stat_activity
        WHERE wait_event_type='Lock' AND $1::integer=ANY(pg_blocking_pids(pid))`, [holderPid])).rows;
      if (rows.length) {
        const locks = await pool.query('SELECT count(*)::integer AS n FROM pg_locks WHERE pid=$1 AND NOT granted', [rows[0].pid]);
        assert.ok(locks.rows[0].n > 0); return rows[0].pid;
      }
      await delay(10);
    }
    assert.fail('E6 expected PostgreSQL lock wait was not observed');
  }
  // Hold a REAL restricted-role service transaction after its callback, before
  // COMMIT, or inject rollback/lost acknowledgement. Service logic is unchanged.
  function transactionWrapper(db, hook) {
    return { client: { serviceAssertionReplay: db.client.serviceAssertionReplay,
      $transaction: (run, options) => db.client.$transaction(async tx => {
      let control = false;
      const proxy = new Proxy(tx, { get(target, key) {
        if (key === '$queryRaw') return async (strings, ...values) => {
          if (strings.join('').includes('FROM "AuthAdmissionControl"')) control = true;
          return target.$queryRaw(strings, ...values);
        };
        return Reflect.get(target, key);
      } });
      const value = await run(proxy);
      if (control) await hook(tx);
      return value;
    }, options) } };
  }
  const sentinel = await database.client.authAdmissionControl.findUnique({ where: { id: 'admission' } });
  const unrelatedSession = await database.client.authSession.findFirst();
  assert.ok(unrelatedSession);
  const originalTrigger = (await pool.query(`SELECT tgenabled FROM pg_trigger
    WHERE tgrelid='"AuthAdmissionReservation"'::regclass AND tgname='auth_admission_reservation_fenced'`)).rows[0].tgenabled;
  const triggerCommands = { O: 'ENABLE', A: 'ENABLE ALWAYS', R: 'ENABLE REPLICA', D: 'DISABLE' };
  let provisioned = 0;
  try {
    // This cluster was created by the parent harness. Harden PUBLIC rather than
    // masking broad grants with a column grant. Never executed on a shared DB.
    await pool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await pool.query('REVOKE CREATE,TEMP ON DATABASE gigzlk_auth_refresh_review FROM PUBLIC');
    for (const role of roles) {
      const password = randomBytes(24).toString('hex');
      await pool.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION`);
      provisioned++;
      await pool.query(`GRANT CONNECT ON DATABASE gigzlk_auth_refresh_review TO "${role}"`);
      await pool.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
      await pool.query(`GRANT SELECT ON "AuthAdmissionControl","AuthAdmissionNamespace","AuthRecoveryWorkerGrant" TO "${role}"`);
      await pool.query(`GRANT UPDATE ("activeHour","closedThroughHour","updatedAt") ON "AuthAdmissionControl" TO "${role}"`);
      await pool.query(`GRANT UPDATE ("closedAt") ON "AuthAdmissionNamespace" TO "${role}"`);
      const roleUrl = new URL(url); roleUrl.username = role; roleUrl.password = password;
      const p = new Pool({ connectionString: roleUrl.href, max: 2, connectionTimeoutMillis: 1000 });
      p.on('error', () => {}); rolePools.push(p);
      const previous = process.env.DATABASE_URL;
      try { process.env.DATABASE_URL = roleUrl.href; roleDbs.push(new DatabaseService()); }
      finally { if (previous === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = previous; }
    }
    const [runtimeRole, adminRole] = roles;
    await pool.query(`GRANT SELECT ON "AuthAdmissionCancellationFence","AuthAdmissionReservation","AuthLoginAttempt","AuthSession","ServiceAssertionReplay","_prisma_migrations" TO "${runtimeRole}"`);
    await pool.query(`GRANT INSERT ON "AuthAdmissionCancellationFence","ServiceAssertionReplay" TO "${runtimeRole}"`);
    for (const [table, columns] of [
      ['AuthRecoveryWorkerGrant', 'id'], ['AuthAdmissionReservation', 'state,"cancelledAt","reconciliationPending"'],
      ['AuthLoginAttempt', 'state,"cancelledAt"'], ['AuthSession', '"revokedAt"'],
    ]) await pool.query(`GRANT UPDATE (${columns}) ON "${table}" TO "${runtimeRole}"`);
    await pool.query(`GRANT UPDATE ("revokedAt") ON "AuthRecoveryWorkerGrant" TO "${adminRole}"`);
    const [runtimeDb, adminDb] = roleDbs;
    const runtime = makeRuntime(runtimeDb), adminStore = new RecoveryGrantStore(adminDb);
    // Synthetic operator authority only; demonstrates independent DB identity,
    // not acceptance of a production administrative authorization mechanism.
    const revoke = (record, store = adminStore) => store.revoke(record.grant.id, record.grant.version, config, () => Promise.resolve());

    await check('E6 effective non-owner roles deny control ID mutation, DDL and inherited privilege escalation', async () => {
      for (let i = 0; i < roles.length; i++) await probe(rolePools[i], async c => {
        const identity = (await c.query(`SELECT current_user AS current,session_user AS session,
          rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,rolreplication,
          has_schema_privilege(current_user,'public','CREATE') AS schema_create,
          has_database_privilege(current_user,current_database(),'TEMP') AS temporary,
          has_table_privilege(current_user,'"AuthAdmissionControl"','UPDATE') AS table_update,
          has_column_privilege(current_user,'"AuthAdmissionControl"','id','UPDATE') AS id_update
          FROM pg_roles WHERE rolname=current_user`)).rows[0];
        assert.deepEqual(identity, { current: roles[i], session: roles[i], rolsuper: false, rolcreatedb: false,
          rolcreaterole: false, rolbypassrls: false, rolreplication: false, schema_create: false, temporary: false,
          table_update: false, id_update: false });
        assert.equal((await c.query('SELECT count(*)::integer AS n FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)')).rows[0].n, 0);
        assert.equal((await c.query(`SELECT count(*)::integer AS n FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)`)).rows[0].n, 0);
        await rejected(c, '42501', () => c.query(`UPDATE "AuthAdmissionControl" SET id='changed' WHERE id='admission'`));
        await rejected(c, '42501', () => c.query('CREATE TABLE public.e6_forbidden(id integer)'));
        await rejected(c, '42501', () => c.query('ALTER TABLE "AuthAdmissionReservation" DISABLE TRIGGER ALL'));
        await rejected(c, '42501', () => c.query("SET LOCAL session_replication_role='replica'"));
        await rejected(c, '42501', () => c.query('SELECT "passwordHash" FROM "Account"'));
        await rejected(c, '42501', () => c.query('DELETE FROM "AuthAdmissionCancellationFence"'));
      });
    });
    await check('E6 restricted control locking and namespace rollover succeed without UPDATE(id)', async () => {
      for (const db of roleDbs) {
        const hour = BigInt(Math.floor(Date.now() / 3600000));
        const oldId = randomUUID();
        const oldHour = (await pool.query(`SELECT h FROM generate_series($1::bigint-1000,$1::bigint-990) h
          WHERE NOT EXISTS(SELECT 1 FROM "AuthAdmissionNamespace" WHERE epoch=$2::uuid AND hour=h) LIMIT 1`, [String(hour), sentinel.epoch])).rows[0].h;
        await pool.query(`INSERT INTO "AuthAdmissionNamespace"(id,epoch,hour,"openedAt") VALUES($1,$2,$3,clock_timestamp())`, [oldId, sentinel.epoch, oldHour]);
        await pool.query(`UPDATE "AuthAdmissionControl" SET "activeHour"=$1,"closedThroughHour"=$2 WHERE id='admission'`, [String(hour - 1n), String(hour - 2n)]);
        const result = await db.client.$transaction(tx => lockAdmissionControl(tx));
        assert.equal(result.activeHour, hour);
        assert.ok((await database.client.authAdmissionNamespace.findUnique({ where: { id: oldId } })).closedAt);
        assert.equal((await database.client.authAdmissionControl.findUnique({ where: { id: 'admission' } })).closedThroughHour, hour - 1n);
      }
    });
    await check('E6 full runtime HTTP cancellation persists fence and atomically cancels consumed session history', async () => {
      const { NestFactory } = require('@nestjs/core');
      const { RecoveryRuntimeController } = require('../dist/recovery-runtime/recovery-runtime.controller.js');
      const { configureHttp } = require('../dist/configure-http.js');
      class RestrictedTestModule {}
      const app = await NestFactory.create({ module: RestrictedTestModule, controllers: [RecoveryRuntimeController],
        providers: [{ provide: RecoveryRuntimeService, useValue: runtime }] }, { logger: false, abortOnError: false });
      configureHttp(app); await app.listen(0, '127.0.0.1');
      try {
        const consumed = await committedRecord(), absent = await grant();
        const send = record => fetch(app.getHttpServer().address() ? `http://127.0.0.1:${app.getHttpServer().address().port}${path}` : '', {
          method: 'POST', headers: { Authorization: 'Bearer ' + serviceProof(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ grantId: record.grant.id, grantVersion: 1, reference: record.binding }),
        });
        for (const record of [consumed, absent, consumed]) {
          const response = await send(record); assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), { ...record.binding, status: 'AUTH_ADMISSION_CANCELLED' });
          assert.equal(await fenceCount(record), 1);
        }
        assert.ok((await database.client.authSession.findUnique({ where: { id: consumed.fixture.session } })).revokedAt);
        assert.equal((await database.client.authLoginAttempt.findUnique({ where: { id: consumed.fixture.attempt } })).state, 'CANCELLED');
        assert.equal((await database.client.authAdmissionReservation.findUnique({ where: { id: consumed.fixture.reservation } })).state, 'CANCELLED');
        assert.ok(await runtimeDb.client.serviceAssertionReplay.count());
      } finally { await app.close(); }
    });
    await check('E6 runtime cannot provision or revoke grants; separate admin revokes without control ID privilege', async () => {
      const r = await grant();
      await probe(rolePools[0], async c => {
        await rejected(c, '42501', () => c.query('INSERT INTO "AuthRecoveryWorkerGrant" SELECT * FROM "AuthRecoveryWorkerGrant" WHERE id=$1', [r.grant.id]));
        await rejected(c, '42501', () => c.query('UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1', [r.grant.id]));
      });
      await revoke(r);
      await assert.rejects(() => dispatch(r, runtime), e => e.getStatus() === 403);
      assert.equal(await fenceCount(r), 0);
      await probe(rolePools[1], c => rejected(c, '42501', () => c.query('INSERT INTO "AuthRecoveryWorkerGrant" SELECT * FROM "AuthRecoveryWorkerGrant" WHERE id=$1', [r.grant.id])));
    });
    await check('E6 separately bound session revocation uses real recovery writer without account-wide authority', async () => {
      const r = await committedRecord();
      const { AuthSessionRecoveryService } = require('../dist/sessions/auth-session-recovery.service.js');
      const service = new AuthSessionRecoveryService(runtimeDb);
      // Authority here is an explicitly synthetic resolved internal scope, not
      // a new live session-revocation route or caller permission.
      assert.deepEqual(await service.revokeSession({ callerIssuer: r.binding.callerIssuer,
        audience: r.binding.audience, contextBinding: r.binding.contextBinding }, r.fixture.session), { status: 'REVOKED' });
      assert.ok((await database.client.authSession.findUnique({ where: { id: r.fixture.session } })).revokedAt);
      assert.equal((await database.client.authLoginAttempt.findUnique({ where: { id: r.fixture.attempt } })).state, 'COMMITTED');
      assert.equal(await fenceCount(r), 0);
    });
    await check('JNP Auth uses 30000ms maximum grant age with independently authenticated runtime and revoker', async () => {
      assert.equal(config.budgets.maxGrantAgeMs, 30000);
      assert.equal(config.budgets.overallMs, 6500);
      assert.equal(config.budgets.maxInFlight, 1);
      const stale = await grant(null, { issuedAt: new Date(Date.now() - 31000) });
      await assert.rejects(() => dispatch(stale, runtime), e => e.getStatus() === 403);
      assert.equal(await fenceCount(stale), 0);
      const fresh = await grant();
      assert.equal((await dispatch(fresh, runtime)).status, 'AUTH_ADMISSION_CANCELLED');
      await revoke(fresh);
      await assert.rejects(() => dispatch(fresh, runtime), e => e.getStatus() === 403);
      assert.equal(await fenceCount(fresh), 1);
    });
    await check('JNP receiver remaining budget clips actual SQL timeouts and expired revoker work rolls back', async () => {
      const { RecoveryDeadline } = require('../dist/recovery-runtime/recovery-deadline.js');
      const { boundedRecoveryTransaction } = require('../dist/recovery-runtime/recovery-store.js');
      // Synthetic elapsed-time advancement around real restricted connections:
      // verifies budget propagation, not measured pool/settlement latency.
      let elapsed = 0;
      const budget = new RecoveryDeadline(1000, () => elapsed);
      const limited = { client: { $transaction: (run, options) => {
        assert.deepEqual(options, { maxWait: 250, timeout: 750 });
        return runtimeDb.client.$transaction(async tx => { elapsed = 700; return run(tx); }, options);
      } } };
      const settings = await boundedRecoveryTransaction(limited, config, tx => tx.$queryRaw`
        SELECT current_setting('lock_timeout') AS lock,current_setting('statement_timeout') AS statement`, budget);
      assert.deepEqual(settings, [{ lock: '250ms', statement: '299ms' }]);
      const r = await grant(); elapsed = 0;
      const expired = new RecoveryDeadline(1000, () => elapsed);
      await assert.rejects(() => adminStore.revoke(r.grant.id, 1, config,
        () => { elapsed = 1000; return Promise.resolve(); }, expired), e => e.getStatus() === 503);
      assert.equal((await database.client.authRecoveryWorkerGrant.findUnique({ where: { id: r.grant.id } })).revokedAt, null);
      assert.equal(await fenceCount(r), 0);
    });
    await check('JNP request-bound final-mutation hooks reject wrong scope and roll back fence or rollover writes', async () => {
      const { AuthAdmissionCancellationService } = require('../dist/sessions/auth-admission-cancellation.service.js');
      const service = new AuthAdmissionCancellationService(runtimeDb);
      for (const rollover of [false, true]) {
        const r = await grant();
        const g = r.grant;
        const evidence = { workerIssuer:g.workerIssuer,workerSubject:g.workerSubject,serviceAudience:g.serviceAudience,
          grantIssuer:g.grantIssuer,grantId:g.id,grantVersion:g.version,action:'CANCEL_LOGIN',
          issuedAtMs:g.issuedAt.getTime(),expiresAtMs:g.expiresAt.getTime() };
        const permission = tx => new RecoveryGrantStore(runtimeDb).requireCurrent(r.binding,evidence,config,tx);
        let waits = 0, mutations = 0;
        const hooks = {context:{binding:r.binding},afterRowLock(){waits++;},beforeFinalMutation(){mutations++;throw Error('synthetic expired permit');}};
        await assert.rejects(() => service.cancelForRecovery(r.binding,permission,{global:1000,perCaller:100},
          {...hooks,context:{binding:{...r.binding,attemptComponent:randomUUID()}}}),e=>e.getStatus()===503);
        assert.equal(waits,0);
        if (rollover) {
          const hour = BigInt(Math.floor(Date.now()/3600000));
          await pool.query(`UPDATE "AuthAdmissionControl" SET "activeHour"=$1,"closedThroughHour"=$2 WHERE id='admission'`,[String(hour-1n),String(hour-2n)]);
        }
        const before = await database.client.authAdmissionControl.findUnique({where:{id:'admission'}});
        await assert.rejects(() => service.cancelForRecovery(r.binding,permission,{global:1000,perCaller:100},hooks),e=>e.getStatus()===503);
        assert.ok(waits>0);assert.equal(mutations,1);assert.equal(await fenceCount(r),0);
        assert.deepEqual(await database.client.authAdmissionControl.findUnique({where:{id:'admission'}}),before);
        // Restore the intentional old-hour fixture using the real cooperating helper.
        if (rollover) await runtimeDb.client.$transaction(tx=>lockAdmissionControl(tx));
      }
    });
    await check('E6 restricted readiness accepts O/A and denies R/D; stale epoch/version cannot mutate', async () => {
      try {
        for (const mode of ['O', 'A', 'R', 'D']) {
          await pool.query(`ALTER TABLE "AuthAdmissionReservation" ${triggerCommands[mode]} TRIGGER auth_admission_reservation_fenced`);
          if (mode === 'O' || mode === 'A') assert.equal((await runtime.readiness()).status, 'READY');
          else await assert.rejects(() => runtime.readiness(), e => e.getStatus() === 503);
        }
      } finally { await pool.query(`ALTER TABLE "AuthAdmissionReservation" ${triggerCommands[originalTrigger]} TRIGGER auth_admission_reservation_fenced`); }
      const r = await grant();
      await assert.rejects(() => dispatch(r, runtime, 2), e => e.getStatus() === 403);
      protectedEpoch = randomUUID();
      try { await assert.rejects(() => dispatch(r, runtime), e => e.getStatus() === 503); }
      finally { protectedEpoch = config.restoreEpoch; }
      assert.equal(await fenceCount(r), 0);
      await assert.rejects(() => dispatch(r, makeRuntime(runtimeDb, new RecoveryRestoreAuthority())), e => e.getStatus() === 503);
    });
    await check('E6 restricted runtime revalidates epoch and grant revocation after observed rollover lock waits', async () => {
      for (const mode of ['epoch', 'revoked']) {
        const r = await grant(), holder = await pool.connect(); let pending;
        try {
          await holder.query('BEGIN');
          await holder.query(`SELECT id FROM "AuthAdmissionControl" WHERE id='admission' FOR UPDATE`);
          // Rollover remains serialized with the blocked request.
          const hour = BigInt(Math.floor(Date.now() / 3600000));
          await holder.query(`UPDATE "AuthAdmissionControl" SET "activeHour"=$1,"closedThroughHour"=$2 WHERE id='admission'`, [String(hour - 1n), String(hour - 2n)]);
          pending = dispatch(r, runtime).then(value => ({ value }), error => ({ error }));
          await waitForBlock(holder.processID);
          if (mode === 'epoch') protectedEpoch = randomUUID();
          else await holder.query('UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1', [r.grant.id]);
          await holder.query('COMMIT');
          const result = await pending; assert.equal(result.value, undefined);
          assert.equal(result.error.getStatus(), mode === 'epoch' ? 503 : 403);
          assert.equal(await fenceCount(r), 0);
        } finally {
          await holder.query('ROLLBACK'); holder.release(); if (pending) await pending;
          protectedEpoch = config.restoreEpoch;
        }
      }
    });
    await check('E6 actual restricted cancellation and admin revocation serialize in both commit orders', async () => {
      for (const mode of ['cancel-first', 'revoke-first']) {
        const r = await grant(); let ready, release;
        const entered = new Promise(resolve => { ready = resolve; }), gate = new Promise(resolve => { release = resolve; });
        const db = transactionWrapper(mode === 'cancel-first' ? runtimeDb : adminDb, async tx => {
          ready((await tx.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid); await gate;
        });
        const first = (mode === 'cancel-first' ? dispatch(r, makeRuntime(db)) : revoke(r, new RecoveryGrantStore(db)))
          .then(value => ({ value }), error => { ready(null); return { error }; });
        let second;
        try {
          const pid = await entered; assert.ok(pid);
          second = (mode === 'cancel-first' ? revoke(r) : dispatch(r, runtime)).then(value => ({ value }), error => ({ error }));
          await waitForBlock(pid);
        } finally { release(); }
        const [a, b] = await Promise.all([first, second]); assert.equal(a.error, undefined);
        if (mode === 'cancel-first') { assert.equal(a.value.status, 'AUTH_ADMISSION_CANCELLED'); assert.equal(b.error, undefined); assert.equal(await fenceCount(r), 1); }
        else { assert.equal(b.error.getStatus(), 403); assert.equal(await fenceCount(r), 0); }
      }
    });
    await check('E6 permission failure and rollback return no success; lost commit acknowledgement reconfirms original scope', async () => {
      const r = await committedRecord();
      await pool.query(`REVOKE UPDATE ("revokedAt") ON "AuthSession" FROM "${runtimeRole}"`);
      try { await assert.rejects(() => dispatch(r, runtime), e => e.getStatus() === 503); }
      finally { await pool.query(`GRANT UPDATE ("revokedAt") ON "AuthSession" TO "${runtimeRole}"`); }
      assert.equal(await fenceCount(r), 0);
      assert.equal((await database.client.authSession.findUnique({ where: { id: r.fixture.session } })).revokedAt, null);
      const rollbackDb = transactionWrapper(runtimeDb, async () => { throw Error('synthetic rollback after mutation'); });
      await assert.rejects(() => dispatch(r, makeRuntime(rollbackDb)), e => e.getStatus() === 503);
      assert.equal(await fenceCount(r), 0);
      const uncertainDb = { client: { serviceAssertionReplay: runtimeDb.client.serviceAssertionReplay,
        $transaction: async (run, options) => {
        let mutation = false;
        const db = transactionWrapper(runtimeDb, async () => { mutation = true; });
        const value = await db.client.$transaction(run, options);
        if (mutation) throw Error('synthetic lost commit acknowledgement');
        return value;
      } } };
      await assert.rejects(() => dispatch(r, makeRuntime(uncertainDb)), e => e.getStatus() === 503);
      assert.equal(await fenceCount(r), 1);
      assert.deepEqual(await dispatch(r, runtime), { ...r.binding, status: 'AUTH_ADMISSION_CANCELLED' });
      assert.equal(await fenceCount(r), 1);
    });
    await require('./recovery-driver-checks.cjs')({check,runtimePool:runtimeDb.pool,runtimeRole,runtimeDb,
      database,config,grant,committedRecord,fenceCount,makeRuntime,serviceProof,path});
    await require('./recovery-awaitable-checks.cjs')({check,pool,url,runtimeDb,runtimeRole,
      database,config,grant,committedRecord,fenceCount,makeRuntime,serviceProof,path});
  } finally {
    protectedEpoch = config.restoreEpoch;
    await pool.query(`ALTER TABLE "AuthAdmissionReservation" ${triggerCommands[originalTrigger]} TRIGGER auth_admission_reservation_fenced`);
    await Promise.allSettled(roleDbs.map(db => db.onModuleDestroy()));
    await Promise.allSettled(rolePools.map(p => p.end()));
    for (const role of roles.slice(0, provisioned)) {
      // These generated roles own no objects. Revoke only their test privileges;
      // do not DROP OWNED/CASCADE or delete any retained fixture rows.
      await pool.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM "${role}"`);
      for (const [table, columns] of [
        ['AuthAdmissionControl', 'id,"activeHour","closedThroughHour","updatedAt"'],
        ['AuthAdmissionNamespace', '"closedAt"'], ['AuthRecoveryWorkerGrant', 'id,"revokedAt"'],
        ['AuthAdmissionReservation', 'state,"cancelledAt","reconciliationPending"'],
        ['AuthLoginAttempt', 'state,"cancelledAt"'], ['AuthSession', '"revokedAt"'],
      ]) await pool.query(`REVOKE UPDATE (${columns}) ON "${table}" FROM "${role}"`);
      await pool.query(`REVOKE ALL ON SCHEMA public FROM "${role}"`);
      await pool.query(`REVOKE ALL ON DATABASE gigzlk_auth_refresh_review FROM "${role}"`);
      await pool.query(`DROP ROLE "${role}"`);
    }
  }
  await check('E6 cleanup removes only generated roles and preserves unrelated control and migration evidence', async () => {
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM pg_roles WHERE rolname=ANY($1::text[])', [roles])).rows[0].n, 0);
    const current = await database.client.authAdmissionControl.findUnique({ where: { id: 'admission' } });
    assert.equal(current.id, sentinel.id); assert.equal(current.epoch, sentinel.epoch); assert.equal(current.enabled, sentinel.enabled);
    assert.deepEqual(await database.client.authSession.findUnique({ where: { id: unrelatedSession.id } }), unrelatedSession);
    assert.equal((await pool.query(`SELECT count(*)::integer AS n FROM "_prisma_migrations" WHERE migration_name='20261207_recovery_worker_grant' AND finished_at IS NOT NULL`)).rows[0].n, 1);
  });
};
