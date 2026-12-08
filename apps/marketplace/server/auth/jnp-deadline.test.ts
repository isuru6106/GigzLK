import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JnpDeadline, JNP_CANCEL_01_PROPOSAL, validateJnpBudgets, type ReceiverHooks } from './jnp-deadline.ts';
import { collectPoolInventory, readPgPool } from './jnp-pool-inventory.ts';
import { prepared, deferred } from './test-model.ts';

// Synthetic timing fixtures using the chosen draft counterproposal; not measured deployment settings.
const profile = JNP_CANCEL_01_PROPOSAL;
function fixture() {
  let time = 0;
  const input = structuredClone({ binding: prepared, jobId: 'synthetic-jnp-job', fence: 1 });
  const execution = new JnpDeadline(input, profile, () => time);
  return { execution, input, advance(ms: number) { time += ms; }, setTime(ms: number) { time = ms; } };
}

test('JNP rejects inconsistent proposal totals and snapshots original identity before asynchronous preflight', async t => {
  const f = fixture(); t.after(() => f.execution.failClosed());
  assert.throws(() => validateJnpBudgets({ ...JNP_CANCEL_01_PROPOSAL, reserve: 2000 }), /joint agreement/);
  assert.equal(profile.preflight + profile.request + profile.application + profile.response + profile.completion + profile.reserve, profile.total);
  Object.assign(f.input.binding.admission, { attemptComponent: 'mutated' }); Object.assign(f.input.binding, { operationId: 'mutated' });
  await f.execution.preflight(async budget => {
    assert.equal(budget.remainingMs(), 500); f.advance(100); budget.assertCurrent();
  });
  assert.deepEqual(f.execution.claim.binding, prepared);
  assert.ok(Object.isFrozen(f.execution.claim.binding.admission));
});

test('JNP receiver-bound receipt/application hooks allocate elapsed time once without wire fields', async () => {
  const f = fixture();
  await f.execution.preflight(async () => { f.advance(100); });
  const result = await f.execution.exchange(async hooks => {
    assert.equal(hooks.requestBudget.remainingMs(), 1000); f.advance(300);
    assert.equal(hooks.requestBodyReceived().remainingMs(), 6500); f.advance(50);
    assert.equal(hooks.applicationStarted().remainingMs(), 6450); f.advance(6000);
    assert.equal(hooks.applicationFinished().remainingMs(), 1000); f.advance(200); return 'validated-fixture';
  });
  assert.equal(result, 'validated-fixture');
  await f.execution.complete(async budget => { assert.equal(budget.remainingMs(), 1000); f.advance(300); });
  assert.deepEqual(f.execution.timings().map(x => x.boundary), ['preflight-start', 'preflight-end', 'request-start',
    'body-received', 'application-start', 'application-end', 'response-validated', 'completion-start', 'completion-end']);
  assert.deepEqual(f.execution.timings().find(x => x.boundary === 'body-received'), { boundary: 'body-received', elapsedMs: 400, remainingMs: 10600 });
  assert.equal(f.execution.pendingOperations(), 0);
  assert.ok(!JSON.stringify(f.execution.timings()).includes('synthetic-jnp-job'));
  assert.ok(!JSON.stringify(f.execution.timings()).includes('grant'));
});

for (const phase of ['preflight', 'request', 'application', 'response', 'completion'] as const) {
  test(`JNP ${phase} deadline aborts while retaining visibility of unresolved underlying work`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fixture(), entered = deferred<void>(), release = deferred<void>();
    t.after(() => f.execution.failClosed());
    const block = async () => { entered.resolve(); await release.promise; };
    let signal: AbortSignal | undefined;
    if (phase !== 'preflight') await f.execution.preflight(async () => {});
    let task: Promise<unknown>;
    if (phase === 'preflight') task = f.execution.preflight(async budget => { signal = budget.signal; await block(); });
    else if (phase === 'completion') {
      await f.execution.exchange(async hooks => { hooks.requestBodyReceived(); hooks.applicationStarted(); hooks.applicationFinished(); });
      task = f.execution.complete(async budget => { signal = budget.signal; await block(); });
    } else task = f.execution.exchange(async hooks => {
      signal = hooks.requestBudget.signal;
      if (phase !== 'request') { hooks.requestBodyReceived(); hooks.applicationStarted(); }
      if (phase === 'response') hooks.applicationFinished();
      await block();
    });
    const rejected = assert.rejects(task, /unconfirmed/); await entered.promise;
    f.advance(profile[phase]); t.mock.timers.tick(profile[phase]);
    await rejected; assert.equal(signal?.aborted, true); assert.equal(f.execution.pendingOperations(), 1);
    assert.equal(f.execution.failureResponseRemainingMs(), profile.reserve);
    f.advance(15000); t.mock.timers.tick(15000);
    assert.equal(f.execution.settlementObservationRemainingMs(), 0);
    assert.equal(f.execution.pendingOperations(), 1); // Neither deadline frees capacity or proves receiver settlement.
    release.resolve(); await new Promise<void>(done => setImmediate(done));
    assert.equal(f.execution.pendingOperations(), 0);
    await assert.rejects(f.execution.complete(async () => assert.fail('Late work must not advance')));
  });
}

test('JNP missing/out-of-order/duplicate receiver markers fail closed rather than inferring server receipt', async t => {
  for (const mode of ['missing', 'out-of-order', 'duplicate']) {
    const f = fixture(); t.after(() => f.execution.failClosed());
    await f.execution.preflight(async () => {});
    await assert.rejects(f.execution.exchange(async hooks => {
      if (mode === 'out-of-order') hooks.applicationFinished();
      if (mode === 'duplicate') { hooks.requestBodyReceived(); hooks.requestBodyReceived(); }
    }));
    await assert.rejects(f.execution.complete(async () => assert.fail('No completion authority')));
  }
});

test('JNP invocation contexts isolate overlapping workers and reject old phase-budget reuse', async t => {
  const one = fixture(), two = fixture(); t.after(() => { one.execution.failClosed(); two.execution.failClosed(); });
  await Promise.all([one.execution.preflight(async () => {}), two.execution.preflight(async () => {})]);
  let hooks!: ReceiverHooks;
  const entered = deferred<void>(), release = deferred<void>();
  const pending = one.execution.exchange(async input => { hooks = input; entered.resolve(); await release.promise; });
  const rejected = assert.rejects(pending); await entered.promise;
  hooks.requestBodyReceived(); hooks.applicationStarted(); one.advance(1001);
  assert.throws(() => hooks.requestBudget.assertCurrent()); // Cannot borrow the 6500ms application allowance.
  release.resolve(); await rejected;
  await two.execution.exchange(async input => { input.requestBodyReceived(); input.applicationStarted(); input.applicationFinished(); });
  assert.equal(await two.execution.complete(async () => 'separate-worker'), 'separate-worker');
});

test('JNP concurrent reuse of one invocation denies and retains its pending operation until actual local settlement', async t => {
  const f = fixture(), entered = deferred<void>(), release = deferred<void>(); t.after(() => f.execution.failClosed());
  const first = f.execution.preflight(async () => { entered.resolve(); await release.promise; });
  const rejected = assert.rejects(first); await entered.promise;
  await assert.rejects(f.execution.preflight(async () => assert.fail('No duplicate preflight dispatch')));
  await rejected; assert.equal(f.execution.pendingOperations(), 1);
  release.resolve(); await new Promise<void>(done => setImmediate(done)); assert.equal(f.execution.pendingOperations(), 0);
});

test('JNP monotonic rollback and idle gaps deny; settlement observation never becomes mutation authority', async t => {
  const f = fixture(); t.after(() => f.execution.failClosed());
  await f.execution.preflight(async () => {}); f.advance(12000);
  await assert.rejects(f.execution.exchange(async () => assert.fail('Expired invocation cannot dispatch')));
  assert.equal(f.execution.failureResponseRemainingMs(), 0);
  assert.equal(f.execution.settlementObservationRemainingMs(), 3000);
  const rollback = fixture(); t.after(() => rollback.execution.failClosed()); rollback.setTime(-1);
  await assert.rejects(rollback.execution.preflight(async () => assert.fail('Clock rollback cannot authorize work')));
});

test('JNP pool inventory snapshots configured/observed totals and exposes incomplete observation without credentials', () => {
  const counters = { totalCount: 2, idleCount: 1, waitingCount: 3, password: 'synthetic-secret' };
  const entries = [
    { id: 'custody', replica: 'bff-1', kind: 'BFF' as const, configuredMax: 4, observed: readPgPool(counters) },
    { id: 'custody', replica: 'bff-2', kind: 'BFF' as const, configuredMax: 4, observed: { total: 1, idle: 1, waiting: 0 } },
    { id: 'auth', replica: 'auth-1', kind: 'AUTH' as const, configuredMax: 5, observed: null },
    { id: 'auth', replica: 'auth-2', kind: 'AUTH' as const, configuredMax: 5, observed: null },
  ];
  const report = collectPoolInventory(entries); counters.totalCount = 99; entries[0].configuredMax = 99;
  assert.equal(report.configuredConnections, 18); assert.equal(report.observedConnections, null);
  assert.deepEqual(report.unobservedPools, ['auth-1/auth', 'auth-2/auth']);
  assert.equal(report.pools[0].observed?.total, 2); assert.ok(Object.isFrozen(report.pools[0]));
  assert.ok(!JSON.stringify(report).includes('synthetic-secret'));
  assert.equal(collectPoolInventory([report.pools[0]]).observedConnections, 2);
  assert.throws(() => collectPoolInventory([report.pools[0], report.pools[0]]));
  assert.throws(() => collectPoolInventory([{ ...report.pools[0], observed: { total: 5, idle: 0, waiting: 0 } }]));
});
