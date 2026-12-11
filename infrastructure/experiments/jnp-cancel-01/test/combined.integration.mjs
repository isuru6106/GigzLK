import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { loadMemberHooks, inventoryWithMember1 } from '../src/composition.mjs';
import { PostgresFenceStore } from '../src/domain/postgres-fence.ts';
import { createAwaitableCustodyLifecycle } from '../src/domain/awaitable-custody.ts';
import { createPersistentRecoveryAttachment } from '../src/domain/awaitable-recovery.mjs';
import { AuthCommitReceiptLookup } from '../src/domain/auth-receipt-lookup.ts';
import { ExecutionWindow, SystemClock } from '../src/domain/clock.ts';
import { SYNTHETIC_AUDIENCE_POLICY } from './support/registrations.ts';
import { prepareOwnedJointAttachment, OWNED_JOINT_PROFILE } from '../src/domain/attachment-readiness.ts';

const c = JSON.parse(process.env.JNP_DISPOSABLE_CONFIG ?? 'null');
if (!c?.domain || !c.persistence || !/^[a-f0-9]{16}$/.test(c.nonce))
  throw Error('Owned PostgreSQL joint runner required; no settlement fallback');
assert.deepEqual(
  JSON.parse(readFileSync(join(c.directory, 'experiment.json'), 'utf8')),
  { experiment: 'JNP-CANCEL-01', nonce: c.nonce },
);
for (const [key, role] of Object.entries({
  auth: 'auth_runtime',
  bff: 'bff_joint_runtime',
  revoker: 'auth_revoker',
  provisioner: 'jnp_provisioning',
})) {
  assert.equal(c[key].host, '127.0.0.1');
  assert.equal(c[key].user, role);
  assert.equal(
    c[key].database,
    `jnp_${key === 'bff' ? 'bff' : 'auth'}_${c.nonce}`,
  );
}
assert.equal(c.persistence.writer.database, 'jnp_fence_' + c.nonce);
const hooks = await loadMemberHooks(),
  req = createRequire(
    new URL('../../../../services/auth/package.json', import.meta.url),
  );
const { DatabaseService } = req('./dist/database.service.js'),
  { RecoveryDomainAttachmentFactory } = req(
    './dist/recovery-runtime/recovery-domain-attachment.js',
  );
const { RecoveryRuntimeService } = req(
    './dist/recovery-runtime/recovery-runtime.service.js',
  ),
  { RecoveryGrantStore, RecoveryRestoreAuthority } = req(
    './dist/recovery-runtime/recovery-store.js',
  );
const { AssertionReplayService } = req(
    './dist/service-auth/assertion-replay.service.js',
  ),
  { parseRecoveryConfig } = req('./dist/recovery-runtime/recovery-config.js');
const { PrismaClient } = req('./dist/generated/prisma/client.js'),
  { PrismaPg } = req('@prisma/adapter-pg');
let db;
const previous = process.env.DATABASE_URL;
try {
  const u = new URL(`postgresql://127.0.0.1:${c.auth.port}/${c.auth.database}`);
  u.username = c.auth.user;
  u.password = c.auth.password;
  process.env.DATABASE_URL = u.href;
  db = new DatabaseService();
} finally {
  if (previous === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previous;
}
const bffPool = new Pool({ ...c.bff, max: 1 }),
  reader = new Pool(c.bffReceiptReader),
  revoker = new hooks.RecoveryDriverPool(c.revoker),
  provisioner = new Pool(c.provisioner);
const writerPool = new Pool({ ...c.persistence.writer, max: 2 }),
  operatorPool = new Pool(c.persistence.operator),
  pools = [bffPool, reader, revoker, provisioner, writerPool, operatorPool];
[db.pool, ...pools].forEach((p) => p.on('error', () => {}));
const revokerDb = {
  client: new PrismaClient({
    adapter: new PrismaPg(revoker, { disposeExternalPool: false }),
  }),
};
// Prepared service profile only. Cold-start timing was observed separately and
// is NOT approved by this readiness flag. No grant/cancellation is performed here.
const attachmentReadiness = await prepareOwnedJointAttachment({ ...c, experiment: 'JNP-CANCEL-01', environmentKind: 'OWNED_DISPOSABLE_TEST', profile: OWNED_JOINT_PROFILE },
  async () => { await db.client.$queryRaw`SELECT 1`; });
assert.equal(attachmentReadiness.domainAttachmentReady, true);
assert.equal(attachmentReadiness.environmentActivated, false);
assert.throws(() => attachmentReadiness.assertEnvironmentActivation());
after(async () => {
  await db.onModuleDestroy();
  await revokerDb.client.$disconnect();
  await Promise.all(pools.map((p) => p.end()));
});
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 }); // Synthetic issuer; real RS256.
const registration = {
  ...SYNTHETIC_AUDIENCE_POLICY.recoveryWorker.registrations[0],
  keys: [
    {
      kid: 'joint-pg',
      pem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    },
  ],
};
const config = parseRecoveryConfig({
  restoreEpoch: c.domain.restoreEpoch,
  registrations: [registration],
  budgets: {
    bodyBytes: 4096,
    overallMs: 6500,
    maxWaitMs: 250,
    transactionMs: 1500,
    statementMs: 750,
    lockMs: 250,
    maxInFlight: 1,
    maxGrantAgeMs: 30000,
    fenceGlobal: 1000,
    fencePerCaller: 100,
  },
});
const path = '/internal/v1/auth/login/admissions/cancel';
function serviceProof() {
  const now = Math.floor(Date.now() / 1000),
    enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const v =
    enc({
      alg: 'RS256',
      typ: 'gigzlk-service-assertion+jwt',
      kid: 'joint-pg',
    }) +
    '.' +
    enc({
      iss: registration.issuer,
      sub: registration.subject,
      aud: registration.audience,
      jti: randomUUID().replaceAll('-', ''),
      iat: now,
      exp: now + 30,
    });
  return (
    v +
    '.' +
    sign('sha256', Buffer.from(v), keys.privateKey).toString('base64url')
  );
}
const fenceCount = (r) =>
  db.client.authAdmissionCancellationFence.count({
    where: { namespaceId: r.namespaceId, attemptComponent: r.attemptComponent },
  });
async function scenario(index, mode = 'success') {
  const record = c.domain.records[index],
    state = {
      offset: 0,
      committed: false,
      began: false,
      rolledBack: false,
      disclosed: 0,
      disclosureRevoked: false,
      held: false,
      failSettlement: mode === 'fail-settlement',
      operatorAllowed: false,
      bffCommitLost: false,
    };
  const events = [],
    proofs = new Map();
  let reached, release;
  const entered = new Promise((r) => {
      reached = r;
    }),
    held = new Promise((r) => {
      release = r;
    });
  await provisioner.query(
    `INSERT INTO "AuthRecoveryWorkerGrant"(id,version,"workerIssuer","workerSubject","serviceAudience","grantIssuer","callerIssuer","contextBinding","namespaceId","admissionEpoch","attemptComponent","restoreEpoch","issuedAt","expiresAt")
    VALUES($1,1,'urn:test:worker','worker1','urn:test:recovery','urn:test:grant-owner','urn:test:bff',$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+interval '1 minute')`,
    [
      record.grantId,
      record.contextBinding,
      record.namespaceId,
      record.epoch,
      record.attemptComponent,
      record.restoreEpoch,
    ],
  );
  const claim = {
    jobId: record.jobId,
    fence: 1,
    binding: {
      callerIssuer: 'urn:test:bff',
      serviceAudience: 'urn:test:bff-service',
      application: 'MARKETPLACE',
      contextBinding: record.contextBinding,
      operationId: record.operationId,
      bffEpoch: 'bff-epoch1',
      selectionGeneration: 0,
      operationFence: 0,
      admission: {
        namespaceId: record.namespaceId,
        epoch: record.epoch,
        attemptComponent: record.attemptComponent,
      },
    },
  };
  const { admission, ...pre } = claim.binding;
  await bffPool.query(
    'INSERT INTO bff_admission_custody(caller_issuer,context_binding,binding,job_id) VALUES($1,$2,$3::jsonb,$4)',
    [pre.callerIssuer, pre.contextBinding, JSON.stringify(pre), claim.jobId],
  );
  await bffPool.query(
    `UPDATE bff_admission_custody SET admission=$2::jsonb,disabled_at=clock_timestamp(),deleted_at=clock_timestamp(),lease_fence=1,lease_until=clock_timestamp()+interval '1 minute' WHERE context_binding=$1`,
    [pre.contextBinding, JSON.stringify(admission)],
  );
  const authority = {
    assertCurrent(scope) {
      assert.deepEqual(scope, c.persistence.scope);
    },
    assertSettlement(_s, t, e, caller) {
      assert.deepEqual(proofs.get(t.ticketId), e);
      if (caller === 'test:operator') assert.equal(state.operatorAllowed, true);
    },
    assertRestore() {
      throw Error('Protected restore unprovisioned');
    },
  }; // Synthetic independent policy only.
  const makeStore = (pool, role) =>
    new PostgresFenceStore(
      pool,
      c.persistence.scope,
      {
        lockMs: 250,
        statementMs: 1000,
        expectedRole: role,
        expectedDatabase: c.persistence.writer.database,
      },
      authority,
    );
  const store = makeStore(writerPool, 'jnp_fence_writer'),
    operator = makeStore(operatorPool, 'jnp_fence_operator'),
    lookup = new AuthCommitReceiptLookup(db.pool, () => {});
  const realClock = new SystemClock(),
    clock = {
      bootId: realClock.bootId,
      monotonicMs: () => realClock.monotonicMs() + state.offset,
      wallMs: () => realClock.wallMs() + state.offset,
    };
  const coordinator = new hooks.JnpDeadline(
    claim,
    hooks.JNP_CANCEL_01_PROPOSAL,
    () => clock.monotonicMs(),
  );
  const window = (phase) =>
    new ExecutionWindow(
      clock,
      phase,
      {
        bootId: clock.bootId,
        monotonicDeadline: clock.monotonicMs() + 1000,
        wallDeadline: clock.wallMs() + 1000,
      },
      100,
    );
  const reference = {
    callerIssuer: 'urn:test:bff',
    audience: 'MARKETPLACE',
    contextBinding: record.contextBinding,
    namespaceId: record.namespaceId,
    epoch: record.epoch,
    attemptComponent: record.attemptComponent,
  };
  let persistent, executor, backendError, bffStore;
  const storePort = {
    enter: async (entry) => {
      const t = await store.enter(entry);
      if (mode === 'hold-entry') {
        reached();
        await held;
      }
      if (mode === 'lost-entry') throw Error('Lost journal entry ACK');
      return t;
    },
    read: store.read.bind(store),
    uncertain: store.uncertain.bind(store),
    operatorRecovery: store.operatorRecovery.bind(store),
    async confirm(t, e, caller) {
      if (mode === 'hold-settlement' && !state.held) {
        state.held = true;
        reached();
        await held;
      }
      if (state.failSettlement) {
        state.failSettlement = false;
        throw Error('Journal settlement unavailable');
      }
      if (e.kind === 'COMMIT_CONFIRMED') {
        const found = await lookup.lookup(t, new AbortController().signal);
        assert.equal(found.status, 'SETTLED');
        assert.deepEqual(found.evidence, e);
      } else assert.ok(state.rolledBack || !state.began);
      proofs.set(t.ticketId, e);
      return store.confirm(t, e, caller);
    },
  };
  const wrappedPool = new Proxy(db.pool, {
    get(target, key) {
      if (key === 'connect')
        return async () => {
          const client = await target.connect();
          return new Proxy(client, {
            get(connection, p) {
              if (p === 'query')
                return async (query, values) => {
                  const sql = typeof query === 'string' ? query : query.text,
                    command = sql.trim().replace(/;\s*$/, '').toUpperCase();
                  if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(command))
                    events.push('SQL:' + command);
                  const result = await connection.query(query, values);
                  if (command === 'BEGIN') state.began = true;
                  if (command === 'ROLLBACK' && result.command === 'ROLLBACK')
                    state.rolledBack = true;
                  if (
                    mode === 'expire-commit' &&
                    /INSERT INTO jnp_domain_receipt/i.test(sql)
                  )
                    state.offset = 1001;
                  if (command === 'COMMIT' && result.command === 'COMMIT') {
                    state.committed = true;
                    if (mode === 'late-commit') state.offset = 1001;
                    if (mode === 'pending-ack') {
                      reached();
                      await held;
                    }
                    if (mode === 'lost-ack')
                      throw Error('Lost actual Auth COMMIT ACK');
                  }
                  return result;
                };
              if (p === 'release')
                return (...args) => {
                  events.push('CLIENT:RELEASE');
                  return connection.release(...args);
                };
              const value = Reflect.get(connection, p, connection);
              return typeof value === 'function'
                ? value.bind(connection)
                : value;
            },
          });
        };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const runtime = new RecoveryRuntimeService(
    db,
    new AssertionReplayService(db),
    { value: config },
    new RecoveryGrantStore(db),
    {
      assertCurrent(epoch) {
        assert.equal(epoch, config.restoreEpoch);
      },
    },
  );
  const bffBudgets = {
    acquireMs: 1000,
    transactionMs: 4000,
    statementMs: 1000,
    lockMs: 400,
    leaseMs: 60000,
    maxInFlight: 1,
  };
  const custody = (phase) => {
    attachmentReadiness.assertAttachment('BFF_CUSTODY');
    const permit = window(phase),
      lifecycle = createAwaitableCustodyLifecycle(
        store,
        claim,
        {
          remainingMs: () => permit.remainingMs(),
          validate(context) {
            assert.equal(
              context.claim.binding.contextBinding,
              record.contextBinding,
            );
            permit.remainingMs();
          },
          assertDisclosure() {
            permit.remainingMs();
          },
        },
        async (t, e) => {
          if (e.kind === 'COMMIT_CONFIRMED') {
            const r = (
              await reader.query(
                'SELECT operation_key,scope_hash,evidence_id FROM bff_jnp_receipt WHERE ticket_id=$1',
                [t.ticketId],
              )
            ).rows[0];
            assert.deepEqual(r, {
              operation_key: t.operationKey,
              scope_hash: t.scopeHash,
              evidence_id: e.evidenceId,
            });
          }
          proofs.set(t.ticketId, e);
        },
      );
    const pool =
      mode !== 'lost-bff'
        ? bffPool
        : new Proxy(bffPool, {
            get(target, p) {
              if (p === 'connect')
                return async () => {
                  const client = await target.connect();
                  return new Proxy(client, {
                    get(connection, k) {
                      if (k === 'query')
                        return async (query, values) => {
                          const r = await connection.query(query, values);
                          if ((typeof query === 'string' ? query : query.text) === 'COMMIT' && state.committed) {
                            state.bffCommitLost = true;
                            throw Error('Lost BFF completion ACK');
                          }
                          return r;
                        };
                      const v = Reflect.get(connection, k, connection);
                      return typeof v === 'function' ? v.bind(connection) : v;
                    },
                  });
                };
              const v = Reflect.get(target, p, target);
              return typeof v === 'function' ? v.bind(target) : v;
            },
          });
    bffStore = new hooks.PostgresAdmissionCustody(
      pool,
      bffBudgets,
      {
        assertCurrent(epoch) {
          assert.equal(epoch, 'bff-epoch1');
        },
      },
      lifecycle,
    );
    return bffStore;
  };
  const dispatch = () =>
    runtime.execute(
      'POST',
      path,
      ['Authorization', 'Bearer ' + serviceProof()],
      Buffer.from(
        JSON.stringify({ grantId: record.grantId, grantVersion: 1, reference }),
      ),
      {
        bind(a, d) {
          executor = persistent.attachment.bind(a, d);
          return executor;
        },
      },
    );
  const run = async () => {
    attachmentReadiness.assertAttachment('AUTH_ADMISSION_CANCEL');
    await coordinator.preflight(async (phase) => {
      const b = custody(phase);
      assert.equal(await b.isCurrentClaim(claim), true);
      assert.equal(await b.isDisabledForRecovery(claim), true);
    });
    const confirmation = await coordinator.exchange(async (receiver) => {
      receiver.requestBodyReceived();
      const phase = receiver.applicationStarted(),
        permit = window(phase);
      const factory = new RecoveryDomainAttachmentFactory(
        new Proxy(db, {
          get(t, k) {
            return k === 'pool' ? wrappedPool : Reflect.get(t, k);
          },
        }),
        { value: config },
      );
      persistent = createPersistentRecoveryAttachment(hooks, {
        factory,
        store: storePort,
        operatorStore: operator,
        caller: 'test:driver',
        operatorCaller: 'test:operator',
        expectedRole: 'auth_runtime',
        expectedDatabase: c.auth.database,
        entry: {
          ticketId: randomUUID(),
          invocationId: randomUUID(),
          original: claim,
        },
        authority: {
          validate(context, ref, stage) {
            assert.deepEqual(context.binding, reference);
            assert.equal(ref.ticketId, persistent.receipt.ticketId);
            events.push('CHECK:' + stage);
            permit.remainingMs();
          },
          remainingMs: () => permit.remainingMs(),
          assertDisclosure() {
            state.disclosed++;
            if (state.disclosureRevoked || mode === 'deny-disclosure')
              throw Error('Disclosure revoked');
            permit.remainingMs();
          },
        },
      });
      if (mode === 'receipt-conflict')
        await db.pool.query(
          `INSERT INTO jnp_domain_receipt(ticket_id,operation_key,scope_hash,evidence_id,domain,stage,auth_reference)
        VALUES($1,$2,$3,'fixture:conflict','AUTH_ADMISSION_CANCEL','AUTH_CANCEL','{}')`,
          [
            persistent.receipt.ticketId,
            persistent.receipt.operationKey,
            persistent.receipt.scopeHash,
          ],
        );
      let result;
      try {
        result = await dispatch();
      } catch (e) {
        backendError = e;
        throw e;
      }
      receiver.applicationFinished();
      assert.deepEqual(result, {
        ...reference,
        status: 'AUTH_ADMISSION_CANCELLED',
      });
      return result;
    });
    return coordinator.complete(async (phase) =>
      custody(phase).complete(claim, confirmation),
    );
  }; // Trusted in-process markers, not distributed timing acceptance.
  const pendingBff = async () =>
    (
      await bffPool.query(
        'SELECT recovery_pending FROM bff_admission_custody WHERE context_binding=$1',
        [record.contextBinding],
      )
    ).rows[0].recovery_pending;
  const authTicket = () => store.read(persistent.entry.ticketId),
    unresolved = async () =>
      (
        await writerPool.query(
          "SELECT * FROM jnp_fence.tickets WHERE scope->'binding'->>'contextBinding'=$1 AND state IN ('ACTIVE','UNCERTAIN')",
          [record.contextBinding],
        )
      ).rows;
  const reconcile = async () => {
    const t = await authTicket(),
      found = await lookup.lookup(t, new AbortController().signal);
    assert.equal(found.status, 'SETTLED');
    proofs.set(t.ticketId, found.evidence);
    state.operatorAllowed = true;
    try {
      return await persistent
        .invocations()[0]
        .lifecycle.reconcileTransaction({
          operationId: randomUUID(),
          ...found.evidence,
        });
    } finally {
      state.operatorAllowed = false;
    }
  };
  return {
    record,
    state,
    events,
    run,
    dispatch,
    runtime,
    entered,
    release,
    pendingBff,
    timings: () => coordinator.timings(),
    authTicket,
    unresolved,
    reconcile,
    store,
    operator,
    proofs,
    custody: () => bffStore,
    get executor() {
      return executor;
    },
    get persistent() {
      return persistent;
    },
    get backendError() {
      return backendError;
    },
    close() {
      release();
      coordinator.failClosed();
    },
  };
}

test('PostgreSQL-only Auth awaited settlement and atomic receipt precede exact BFF completion', async () => {
  const f = await scenario(0);
  try {
    assert.equal(await f.run(), true);
    assert.equal(await f.pendingBff(), false);
    assert.equal(f.state.disclosed, 1);
    assert.equal((await f.authTicket()).state, 'COMMIT_CONFIRMED');
    assert.equal((await f.unresolved()).length, 0);
    assert.equal(await fenceCount(f.record), 1);
    assert.ok(
      (
        await db.client.authSession.findUnique({
          where: { id: f.record.session },
        })
      ).revokedAt,
    );
    assert.equal(f.executor.status().outcome, 'COMMIT_CONFIRMED');
    assert.equal(f.persistent.domainAttachmentReady, false);
  } finally {
    f.close();
  }
});
for (const [index, change] of [
  [9, 'expired'],
  [10, 'revoked'],
])
  test(`PostgreSQL post-cleanup ${change} disclosure denial preserves confirmed commit`, async () => {
    const f = await scenario(index),
      original = PrismaClient.prototype.$disconnect;
    let reached,
      release,
      finished = false;
    const entered = new Promise((r) => {
        reached = r;
      }),
      held = new Promise((r) => {
        release = r;
      });
    PrismaClient.prototype.$disconnect = async function () {
      await original.call(this);
      if (this !== db.client && this !== revokerDb.client) {
        reached();
        await held;
      }
    };
    const pending = f.run().then(
      (value) => {
        finished = true;
        return { value };
      },
      (error) => {
        finished = true;
        return { error };
      },
    );
    try {
      assert.equal(
        await Promise.race([
          entered.then(() => 'cleanup'),
          pending.then(() => 'early'),
        ]),
        'cleanup',
      );
      const known = await f.authTicket();
      assert.equal(known.state, 'COMMIT_CONFIRMED');
      assert.equal(finished, false);
      assert.equal(f.state.disclosed, 0);
      assert.equal(f.executor.status().outcome, 'COMMIT_CONFIRMED');
      if (change === 'expired') f.state.offset = 1001;
      else f.state.disclosureRevoked = true;
      release();
      assert.ok((await pending).error);
      assert.equal(f.backendError.getStatus(), 503);
      assert.equal(f.backendError.getResponse().code, 'AUTH_UNAVAILABLE');
      assert.deepEqual(await f.authTicket(), known);
      assert.equal(await f.pendingBff(), true);
      assert.equal(f.events.includes('SQL:ROLLBACK'), false);
      assert.equal((await f.unresolved()).length, 0);
    } finally {
      release();
      await pending;
      PrismaClient.prototype.$disconnect = original;
      f.close();
    }
  });
test('real pre-COMMIT expiry rolls cancellation and receipt back before COMMIT submission', async () => {
  const f = await scenario(1, 'expire-commit');
  try {
    await assert.rejects(f.run());
    assert.equal(f.events.includes('SQL:COMMIT'), false);
    assert.equal(f.state.rolledBack, true);
    assert.equal(await fenceCount(f.record), 0);
    assert.equal((await f.authTicket()).state, 'ROLLBACK_CONFIRMED');
    assert.equal(
      (
        await db.pool.query(
          'SELECT 1 FROM jnp_domain_receipt WHERE ticket_id=$1',
          [f.persistent.receipt.ticketId],
        )
      ).rowCount,
      0,
    );
    assert.equal(await f.pendingBff(), true);
  } finally {
    f.close();
  }
});
test('lost actual Auth COMMIT ACK retains PostgreSQL guard until exact operator receipt reconciliation', async () => {
  const f = await scenario(2, 'lost-ack');
  try {
    await assert.rejects(f.run());
    assert.equal(f.state.committed, true);
    assert.equal(f.executor.status().outcome, 'UNCONFIRMED');
    assert.equal((await f.authTicket()).state, 'UNCERTAIN');
    assert.equal((await f.unresolved()).length, 1);
    await assert.rejects(
      f.operator.transition({
        ...c.persistence.scope,
        revision: '2',
        epoch: randomUUID(),
      }),
    );
    await assert.rejects(f.dispatch());
    await assert.rejects(
      f.persistent
        .invocations()[0]
        .lifecycle.reconcileTransaction({ wrong: true }),
    );
    const old = await f.authTicket();
    await f.reconcile();
    const settled = await f.authTicket();
    assert.equal(settled.state, 'COMMIT_CONFIRMED');
    assert.equal(settled.invocationId, old.invocationId);
    assert.equal(settled.scopeHash, old.scopeHash);
    assert.equal((await f.unresolved()).length, 0);
    await assert.rejects(f.dispatch());
    assert.equal(await f.pendingBff(), true);
  } finally {
    f.close();
  }
});
for (const [index, mode] of [
  [3, 'late-commit'],
  [4, 'deny-disclosure'],
])
  test(`real ${mode} preserves PostgreSQL commit while withholding success`, async () => {
    const f = await scenario(index, mode);
    try {
      await assert.rejects(f.run());
      assert.equal(f.executor.status().outcome, 'COMMIT_CONFIRMED');
      assert.equal((await f.authTicket()).state, 'COMMIT_CONFIRMED');
      assert.equal(await f.pendingBff(), true);
      assert.equal(f.events.includes('SQL:ROLLBACK'), false);
    } finally {
      f.close();
    }
  });
test('independent restricted revoker denies actual attached Auth writer and default restore remains denying', async () => {
  const f = await scenario(5);
  try {
    await new RecoveryGrantStore(revokerDb).revoke(
      f.record.grantId,
      1,
      config,
      async () => {},
    );
    await assert.rejects(f.run());
    assert.equal(f.backendError.getStatus(), 503);
    assert.equal(await fenceCount(f.record), 0);
    assert.equal((await f.authTicket()).state, 'ROLLBACK_CONFIRMED');
    const denied = new RecoveryRuntimeService(
      db,
      new AssertionReplayService(db),
      { value: config },
      new RecoveryGrantStore(db),
      new RecoveryRestoreAuthority(),
    );
    await assert.rejects(denied.execute('POST', path, [], Buffer.from('{}')));
  } finally {
    f.close();
  }
});
test('pending actual COMMIT ACK retains PostgreSQL entry then records late acknowledgement accurately', async () => {
  const f = await scenario(6, 'pending-ack'),
    pending = f.run().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
  try {
    assert.equal(
      await Promise.race([
        f.entered.then(() => 'barrier'),
        pending.then(() => 'early'),
      ]),
      'barrier',
    );
    assert.equal((await f.authTicket()).state, 'ACTIVE');
    assert.equal(f.executor.status().outcome, 'UNCONFIRMED');
    f.state.offset = 1001;
    f.release();
    assert.ok((await pending).error);
    assert.equal((await f.authTicket()).state, 'COMMIT_CONFIRMED');
    assert.equal(await f.pendingBff(), true);
  } finally {
    f.release();
    await pending;
    f.close();
  }
});
test('concurrent PostgreSQL invocations share Auth service pool without sharing ticket ownership', async () => {
  const a = await scenario(7),
    b = await scenario(8);
  try {
    assert.deepEqual(await Promise.all([a.run(), b.run()]), [true, true]);
    const one = await a.authTicket(),
      two = await b.authTicket();
    assert.notEqual(one.ticketId, two.ticketId);
    assert.notEqual(one.operationKey, two.operationKey);
    const inventory = inventoryWithMember1(hooks, [
      { id: 'auth-shared', replica: 'joint', kind: 'AUTH', pool: db.pool },
      { id: 'bff', replica: 'joint', kind: 'BFF', pool: bffPool },
      { id: 'bff-receipts', replica: 'joint', kind: 'SHARED', pool: reader },
      { id: 'revoker', replica: 'joint', kind: 'REVOKER', pool: revoker },
      {
        id: 'provisioner',
        replica: 'joint',
        kind: 'PROVISIONER',
        pool: provisioner,
      },
      {
        id: 'journal-writer',
        replica: 'joint',
        kind: 'SHARED',
        pool: writerPool,
      },
      {
        id: 'journal-operator',
        replica: 'joint',
        kind: 'ADMIN',
        pool: operatorPool,
      },
    ]);
    assert.equal(inventory.configuredConnections, 12);
    assert.equal(inventory.unobservedPools.length, 0);
    console.log('PostgreSQL joint pool inventory:', JSON.stringify(inventory));
  } finally {
    a.close();
    b.close();
  }
});
test('awaited PostgreSQL entry blocks Auth acquisition before durable entry finishes', async () => {
  const f = await scenario(11, 'hold-entry'),
    pending = f.run().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
  try {
    assert.equal(
      await Promise.race([
        f.entered.then(() => 'entry'),
        pending.then(() => 'early'),
      ]),
      'entry',
    );
    assert.equal(f.state.began, false);
    assert.equal((await f.authTicket()).state, 'ACTIVE');
    assert.equal(await fenceCount(f.record), 0);
    f.release();
    assert.equal((await pending).value, true);
  } finally {
    f.release();
    await pending;
    f.close();
  }
});
test('native COMMIT precedes awaited PostgreSQL journal settlement without retaining Auth row locks', async () => {
  const f = await scenario(12, 'hold-settlement'),
    pending = f.run().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
  try {
    assert.equal(
      await Promise.race([
        f.entered.then(() => 'settlement'),
        pending.then(() => 'early'),
      ]),
      'settlement',
    );
    assert.equal(f.executor.status().outcome, 'COMMIT_CONFIRMED');
    assert.equal((await f.authTicket()).state, 'ACTIVE');
    assert.equal(f.state.disclosed, 0);
    const client = await revoker.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='100ms'");
      await client.query(
        'SELECT id FROM "AuthAdmissionControl" WHERE id=\'admission\' FOR UPDATE',
      );
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    f.release();
    assert.equal((await pending).value, true);
  } finally {
    f.release();
    await pending;
    f.close();
  }
});
test('failed journal settlement preserves native COMMIT and fresh exact receipt reconciliation', async () => {
  const f = await scenario(13, 'fail-settlement');
  try {
    await assert.rejects(f.run());
    assert.equal(f.executor.status().outcome, 'COMMIT_CONFIRMED');
    assert.equal((await f.unresolved()).length, 1);
    assert.equal(f.state.disclosed, 0);
    await f.reconcile();
    assert.equal((await f.authTicket()).state, 'COMMIT_CONFIRMED');
    assert.equal(await f.pendingBff(), true);
  } finally {
    f.close();
  }
});
test('lost BFF completion ACK retains PostgreSQL ticket and private quarantine through receipt reconciliation', async () => {
  const f = await scenario(14, 'lost-bff');
  try {
    assert.equal(await f.run(), false);
    assert.equal(f.state.bffCommitLost, true);
    assert.equal(await f.pendingBff(), false);
    const rows = await f.unresolved();
    assert.equal(rows.length, 1);
    const t = await f.store.read(rows[0].ticket_id);
    assert.equal(t.stage, 'bff-complete');
    assert.equal(t.state, 'UNCERTAIN');
    assert.equal(f.custody().capacity().quarantined, 1);
    const r = (
      await reader.query('SELECT * FROM bff_jnp_receipt WHERE ticket_id=$1', [
        t.ticketId,
      ])
    ).rows[0];
    assert.equal(r.operation_key, t.operationKey);
    assert.equal(r.scope_hash, t.scopeHash);
    const e = { kind: 'COMMIT_CONFIRMED', evidenceId: r.evidence_id };
    f.proofs.set(t.ticketId, e);
    f.state.operatorAllowed = true;
    await f.operator.operatorRecovery(t, e, 'test:operator', randomUUID());
    f.state.operatorAllowed = false;
    assert.equal((await f.unresolved()).length, 0);
    assert.equal(f.custody().capacity().quarantined, 1);
  } finally {
    f.close();
  }
});
test('receipt ACLs remain immutable and journal writer cannot invoke privileged recovery writes', async () => {
  await assert.rejects(
    db.pool.query('DELETE FROM jnp_domain_receipt'),
    (e) => e.code === '42501',
  );
  await assert.rejects(
    writerPool.query(
      'INSERT INTO jnp_fence.recovery_operations VALUES($1,$2,$3,$4,$5)',
      ['x', randomUUID(), randomUUID(), '0'.repeat(64), '{}'],
    ),
    (e) => e.code === '42501',
  );
  await assert.rejects(
    reader.query('INSERT INTO bff_jnp_receipt VALUES($1,$2,$3,$4)', [
      randomUUID(),
      '0'.repeat(64),
      '0'.repeat(64),
      'x',
    ]),
    (e) => e.code === '42501',
  );
});
test('lost PostgreSQL entry ACK keeps original guard without acquiring Auth or inventing a replacement', async () => {
  const f = await scenario(15, 'lost-entry');
  try {
    await assert.rejects(f.run());
    assert.equal(f.state.began, false);
    assert.equal(await fenceCount(f.record), 0);
    const t = await f.authTicket();
    assert.ok(['ACTIVE', 'UNCERTAIN'].includes(t.state));
    assert.equal((await f.unresolved()).length, 1);
    await assert.rejects(f.reconcile());
    assert.equal((await f.unresolved()).length, 1); // Missing receipt cannot prove rollback.
    // Fixture observer positively saw no Auth acquisition; explicit operator proof,
    // not absence, permits this owned test's terminal recovery.
    const e = {
      kind: 'ROLLBACK_CONFIRMED',
      evidenceId: 'fixture:observed-no-BEGIN',
    };
    f.proofs.set(t.ticketId, e);
    f.state.operatorAllowed = true;
    await f.operator.operatorRecovery(t, e, 'test:operator', randomUUID());
    f.state.operatorAllowed = false;
    assert.equal((await f.unresolved()).length, 0);
  } finally {
    f.close();
  }
});
test('Auth receipt conflict atomically rolls back cancellation/session mutations and retains conflicting evidence', async () => {
  const f = await scenario(16, 'receipt-conflict');
  try {
    await assert.rejects(f.run());
    assert.equal(await fenceCount(f.record), 0);
    assert.equal((await f.authTicket()).state, 'ROLLBACK_CONFIRMED');
    assert.equal(
      (
        await db.client.authSession.findUnique({
          where: { id: f.record.session },
        })
      ).revokedAt,
      null,
    );
    assert.equal(
      (
        await db.pool.query(
          'SELECT evidence_id FROM jnp_domain_receipt WHERE ticket_id=$1',
          [f.persistent.receipt.ticketId],
        )
      ).rows[0].evidence_id,
      'fixture:conflict',
    );
  } finally {
    f.close();
  }
});
test('real Auth control-row wait rechecks separately committed grant revocation before mutation', async () => {
  const f = await scenario(17),
    holder = await revoker.connect();
  let pending;
  try {
    await holder.query('BEGIN');
    await holder.query(
      'SELECT id FROM "AuthAdmissionControl" WHERE id=\'admission\' FOR UPDATE',
    );
    const pid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0]
      .pid;
    pending = f.run().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
    let blocked = false;
    for (let i = 0; i < 100; i++) {
      await holder.query('SELECT pg_stat_clear_snapshot()');
      if (
        (
          await holder.query(
            'SELECT pid FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',
            [pid],
          )
        ).rowCount
      ) {
        blocked = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 2));
    }
    assert.equal(blocked, true);
    await holder.query(
      'UPDATE "AuthRecoveryWorkerGrant" SET "revokedAt"=clock_timestamp() WHERE id=$1',
      [f.record.grantId],
    );
    await holder.query('COMMIT');
    assert.ok((await pending).error);
    assert.equal(f.backendError.getStatus(), 503);
    assert.equal(await fenceCount(f.record), 0);
    assert.equal((await f.authTicket()).state, 'ROLLBACK_CONFIRMED');
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
    if (pending) await pending;
    f.close();
  }
});

test('owned attachment profile measures five sequential PostgreSQL-only success repetitions without approving capacity', async () => {
  const samples = [];
  for (let index = 18; index < 23; index++) {
    const f = await scenario(index);
    try {
      assert.equal(await f.run(), true);
      const timings = f.timings(), at = boundary => timings.find(t => t.boundary === boundary).elapsedMs;
      samples.push({ preflightMs: at('preflight-end') - at('preflight-start'),
        applicationMs: at('application-end') - at('body-received'), completionMs: at('completion-end') - at('completion-start'), totalMs: at('completion-end') });
    } finally { f.close(); }
  }
  const ranges = Object.fromEntries(Object.keys(samples[0]).map(key => { const values = samples.map(s => s[key]);
    return [key, { min: Math.min(...values), max: Math.max(...values), mean: values.reduce((a,b) => a+b,0)/values.length }]; }));
  const report = { profile: OWNED_JOINT_PROFILE, platform: process.platform, node: process.version,
    postgres: (await db.pool.query('SHOW server_version')).rows[0].server_version,
    repetitions: samples.length, concurrency: 1, workload: 'Auth cancellation and exact BFF completion; setup excluded; in-process receiver markers; synthetic authority',
    configured: { responseMs: 11000, observationMs: 4000, permitMs: 1000, marginMs: 100, transactionCeilingMs: 1500, jointPoolMax: 12, ownedClusterMax: 30 }, ranges, samples };
  writeFileSync(join(c.directory, 'attachment-measurements.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log('OWNED_ATTACHMENT_MEASUREMENT', JSON.stringify({ ...report, samples: undefined }));
});
