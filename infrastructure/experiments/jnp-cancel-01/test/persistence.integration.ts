import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { Pool } from 'pg';
import { PostgresFenceStore, FenceUnconfirmed, type IndependentAuthority, type Ticket, type Evidence } from '../src/domain/postgres-fence.ts';
import { ReconciliationWorker, assertDomainReady } from '../src/domain/reconciliation.ts';
import { PgCommitReceiptLookup } from '../src/domain/receipt-lookup.ts';
import { SystemClock } from '../src/domain/clock.ts';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// @ts-expect-error Existing server-only JS transport composition.
import { createNativeCancellationTransport, createDomainRuntime } from '../src/domain/transport.mjs';
const c = JSON.parse(process.env.JNP_DISPOSABLE_CONFIG ?? 'null');
if (!c?.persistence || !/^[a-f0-9]{16}$/.test(c.nonce)) throw Error('Use owned persistence runner');
const marker = JSON.parse(readFileSync(join(c.directory, 'experiment.json'), 'utf8'));
if (marker.nonce !== c.nonce || marker.experiment !== 'JNP-CANCEL-01') throw Error('Ownership mismatch');
const config = c.persistence;
for (const [key, role] of Object.entries({ writer: 'jnp_fence_writer', worker: 'jnp_fence_worker', operator: 'jnp_fence_operator' })) {
  if (config[key].host !== '127.0.0.1' || config[key].database !== 'jnp_fence_' + c.nonce || config[key].user !== role) throw Error('Not an owned independent test database');
}
const writerPool = new Pool({ ...config.writer, max: 2 }), workerPool = new Pool({ ...config.worker, max: 3 }), operatorPool = new Pool(config.operator);
const application = new Pool({ ...c.auth, max: 2 });
const pools = [writerPool, workerPool, operatorPool, application]; pools.forEach(p => p.on('error', () => {}));
after(async () => { await Promise.all(pools.map(p => p.end())); });
const proofs = new Map<string, Evidence>();
let authorized = true;
const authority: IndependentAuthority = {
  assertCurrent(scope) { assert.equal(authorized, true); assert.deepEqual(scope, config.scope); },
  assertSettlement(_scope, t, e, caller) { assert.ok(caller.startsWith('test:')); assert.deepEqual(proofs.get(t.ticketId), e); },
  assertRestore() {},
}; // Explicit synthetic independent policy. SQL storage/roles and transport are REAL.
const store = (pool = writerPool, role = 'jnp_fence_writer') => new PostgresFenceStore(pool, config.scope,
  { lockMs: 250, statementMs: 1000, expectedRole: role, expectedDatabase: config.writer.database }, authority);
const writer = store(), workerStore = store(workerPool, 'jnp_fence_worker'), operator = store(operatorPool, 'jnp_fence_operator');
function original() { return { jobId: randomUUID(), fence: 1, binding: { callerIssuer: 'urn:test:bff', serviceAudience: 'urn:test:bff-service',
  application: 'MARKETPLACE' as const, contextBinding: randomUUID(), operationId: randomUUID(), bffEpoch: 'bff-epoch1', selectionGeneration: 0, operationFence: 0,
  admission: { namespaceId: randomUUID(), epoch: randomUUID(), attemptComponent: randomUUID() } } }; }
const input = () => ({ ticketId: randomUUID(), invocationId: randomUUID(), stage: 'auth-cancel', original: original() });
async function noStart(t: Ticket) { const proof = { kind: 'ROLLBACK_CONFIRMED' as const, evidenceId: 'no-BEGIN:' + t.ticketId }; proofs.set(t.ticketId, proof); return writer.confirm(t, proof, 'test:driver'); }
async function receipt(t: Ticket) {
  const client = await application.connect();
  try { await client.query('BEGIN');
    await client.query('INSERT INTO jnp_fixture_operations VALUES($1,1)', [t.ticketId]);
    await client.query(`INSERT INTO jnp_domain_receipt(ticket_id,operation_key,scope_hash,evidence_id,domain,stage,auth_reference)
      VALUES($1,$2,$3,$4,'AUTH_ADMISSION_CANCEL','AUTH_CANCEL',$5)`, [t.ticketId,t.operationKey,t.scopeHash,'receipt:' + t.ticketId, JSON.stringify(t.scope)]);
    assert.equal((await client.query('COMMIT')).command, 'COMMIT');
    // Fault fixture knows the actual commit happened, but application response is lost.
  } finally { client.release(); }
}
const lookup = new PgCommitReceiptLookup(application);
const authorizedLookup = { async lookup(t: Ticket, signal: AbortSignal) {
  const result = await lookup.lookup(t, signal); if (result.status === 'SETTLED') proofs.set(t.ticketId, result.evidence); return result;
} };
test('separate fence database and direct restricted identities deny owner escalation/DDL/deletion', async () => {
  for (const p of [writerPool, workerPool, operatorPool]) {
    const row = (await p.query('SELECT current_user,session_user,current_database() AS db')).rows[0];
    assert.equal(row.current_user, row.session_user); assert.equal(row.db, 'jnp_fence_' + c.nonce);
    for (const sql of ['SET ROLE jnp_migration_owner','CREATE TABLE jnp_fence.forbidden(id int)','DELETE FROM jnp_fence.tickets','TRUNCATE jnp_fence.tickets'])
      await assert.rejects(p.query(sql), (e: unknown) => { assert.equal((e as { code: string }).code, '42501'); return true; });
  }
  await assert.rejects(writerPool.query('UPDATE jnp_fence.tickets SET owner_fence=2'), (e: unknown) => { assert.equal((e as { code: string }).code, '42501'); return true; });
});
test('transactional idempotent admission rejects changed identity, concurrent takeover and overcapacity', async () => {
  const a = input(), t = await writer.enter(a); assert.deepEqual(await writer.enter(a), t);
  await assert.rejects(writer.enter({ ...a, invocationId: randomUUID() }));
  const takeover = { ...input(), original: { ...a.original, fence: 2 }, stage: 'bff-complete' };
  await assert.rejects(writer.enter(takeover));
  const b = await writer.enter(input()); await assert.rejects(writer.enter(input()));
  await noStart(t); await noStart(b);
  const next = await writer.enter(takeover); assert.equal(next.ownerFence, 2); await noStart(next);
});
test('entry/restore serialize in both commit orders; unresolved state cannot expire itself', async () => {
  const t = await writer.enter(input()); const next = { ...config.scope, epoch: randomUUID(), revision: '2' };
  await assert.rejects(operator.transition(next)); await writer.uncertain(t);
  assert.equal((await writer.read(t.ticketId))!.state, 'UNCERTAIN'); await assert.rejects(operator.transition(next)); await noStart(t);
  // Independent transition authority must also agree; a storage epoch isn't approval.
  const blocked = { ...authority, assertRestore() { throw Error('Not approved'); } };
  const denyTransition = new PostgresFenceStore(operatorPool, config.scope,
    { lockMs: 250, statementMs: 1000, expectedRole: 'jnp_fence_operator', expectedDatabase: config.writer.database }, blocked);
  await assert.rejects(denyTransition.transition(next));
});
test('lost fence COMMIT ACK recovers the ORIGINAL entry after reconstruction, never creates replacement', async () => {
  let drop = true;
  const lossyPool = new Proxy(writerPool, { get(target, prop) {
    if (prop === 'connect') return async () => {
      const real = await target.connect();
      return new Proxy(real, { get(client, key) {
        if (key === 'query') return async (sql: string, values?: unknown[]) => { const r = await client.query(sql, values); if (sql === 'COMMIT' && drop) { drop = false; throw Error('Lost real ACK'); } return r; };
        const value = Reflect.get(client,key,client); return typeof value === 'function' ? value.bind(client) : value;
      } });
    };
    const value = Reflect.get(target,prop,target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  const a = input(); await assert.rejects(store(lossyPool).enter(a), FenceUnconfirmed);
  const reconstructed = store(); const retained = await reconstructed.read(a.ticketId); assert.ok(retained); assert.equal(retained.invocationId, a.invocationId);
  assert.deepEqual(await reconstructed.enter(a), retained); await assert.rejects(reconstructed.enter({ ...input(), original: a.original })); await noStart(retained);
});
test('real business COMMIT/receipt with lost response reconciles without repeating mutation', async () => {
  const t = await writer.enter(input()); await receipt(t); await writer.uncertain(t);
  const worker = new ReconciliationWorker(workerStore, { workerId: 'test:worker', leaseMs: 1000, retryMs: 10, maxAttempts: 3, batchSize: 1 }, authorizedLookup);
  assert.deepEqual(await worker.runOnce(new AbortController().signal), { examined: 1, settled: 1, pending: 0 });
  assert.equal((await writer.read(t.ticketId))!.state, 'COMMIT_CONFIRMED');
  assert.deepEqual(await worker.runOnce(new AbortController().signal), { examined: 0, settled: 0, pending: 0 });
  assert.equal((await application.query('SELECT count(*)::int AS n FROM jnp_fixture_operations WHERE id=$1', [t.ticketId])).rows[0].n, 1);
});
test('unknown receipt never proves rollback; exhausted work becomes manual but guard stays active', async () => {
  const t = await writer.enter(input()); assert.deepEqual(await lookup.lookup(t,new AbortController().signal), { status: 'UNKNOWN' });
  const worker = new ReconciliationWorker(workerStore, { workerId: 'test:worker', leaseMs: 1000, retryMs: 1, maxAttempts: 1, batchSize: 1 }, authorizedLookup);
  assert.equal((await worker.runOnce(new AbortController().signal)).pending, 1);
  const pending = (await writer.read(t.ticketId))!; assert.equal(pending.state, 'UNCERTAIN'); assert.equal(pending.manualReview, true);
  await assert.rejects(writer.enter({ ...input(), original: t.scope })); await assert.rejects(operator.transition({ ...config.scope, epoch: randomUUID(), revision: '2' }));
  await noStart(t); // Test fixture knows no application transaction was ever opened.
});
test('expired worker lease cannot settle another worker claim or reset original ownership', async () => {
  const t = await writer.enter(input()), old = (await workerStore.claim('test:old-worker',1))!;
  await new Promise(resolve => setTimeout(resolve,20));
  const fresh = (await workerStore.claim('test:new-worker',1000))!; assert.notEqual(old.id, fresh.id);
  const evidence = { kind: 'ROLLBACK_CONFIRMED' as const, evidenceId: 'no-BEGIN:' + t.ticketId }; proofs.set(t.ticketId,evidence);
  await assert.rejects(workerStore.reconcile(old,evidence)); await workerStore.reconcile(fresh,evidence);
  const row = (await writer.read(t.ticketId))!; assert.equal(row.invocationId,t.invocationId); assert.equal(row.ownerFence,t.ownerFence);
});
test('lease freshness is re-read with database time AFTER a real ticket-row lock wait', async () => {
  const t = await writer.enter(input()), lease = (await workerStore.claim('test:waiter',80))!;
  const evidence = {kind:'ROLLBACK_CONFIRMED' as const,evidenceId:'no-BEGIN:' + t.ticketId}; proofs.set(t.ticketId,evidence);
  const holder = await workerPool.connect(); let pending: Promise<void> | undefined;
  const delayed = new PostgresFenceStore(workerPool,config.scope,{lockMs:1000,statementMs:2000,expectedRole:'jnp_fence_worker',expectedDatabase:config.writer.database},authority);
  try {
    await holder.query('BEGIN'); await holder.query('SELECT ticket_id FROM jnp_fence.tickets WHERE ticket_id=$1 FOR UPDATE',[t.ticketId]);
    const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    pending=assert.rejects(delayed.reconcile(lease,evidence),error=>{assert.equal((error as Error).message,'Domain fence unavailable');return true;});
    let blocked=false;
    for(let i=0;i<30;i++){
      const rows=(await workerPool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type='Lock' AND $1::int=ANY(pg_blocking_pids(pid))",[pid])).rows;
      if(rows.length){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,5));
    }
    assert.equal(blocked,true);await new Promise(resolve=>setTimeout(resolve,90));await holder.query('ROLLBACK');await pending;
    assert.equal((await writer.read(t.ticketId))!.state,'ACTIVE');
    const fresh=(await workerStore.claim('test:fresh',1000))!;await workerStore.reconcile(fresh,evidence);
  }finally{await holder.query('ROLLBACK');holder.release();if(pending)await pending;}
});
test('operator recovery is caller-scoped/idempotent and conflicting proof cannot rewrite confirmed commit', async () => {
  const t = await writer.enter(input()); await receipt(t); await writer.uncertain(t);
  const result = await authorizedLookup.lookup(t,new AbortController().signal); assert.equal(result.status,'SETTLED'); if(result.status!=='SETTLED') throw Error();
  const op = randomUUID(); const known = await operator.operatorRecovery(t,result.evidence,'test:operator',op);
  assert.deepEqual(await operator.operatorRecovery(t,result.evidence,'test:operator',op),known);
  await assert.rejects(operator.operatorRecovery({ ...t,ownerFence:2 },result.evidence,'test:operator',op));
  await assert.rejects(operator.operatorRecovery(t,{kind:'ROLLBACK_CONFIRMED',evidenceId:'not-proof'},'test:operator',op));
  await assert.rejects(writerPool.query("UPDATE jnp_fence.tickets SET state='ROLLBACK_CONFIRMED' WHERE ticket_id=$1",[t.ticketId]), (e: unknown)=>{assert.equal((e as {code:string}).code,'23514');return true;});
  assert.equal((await writer.read(t.ticketId))!.state,'COMMIT_CONFIRMED');
});
test('authority loss/default-deny denies recovery and normal runtime regardless of caller flag', async () => {
  const t = await writer.enter(input()); authorized = false;
  try { await assert.rejects(writer.read(t.ticketId)); await assert.rejects(workerStore.claim('test:worker',1000)); }
  finally { authorized = true; }
  assert.throws(assertDomainReady); assert.throws(()=>createDomainRuntime({domainAttachmentReady:true})); await noStart(t);
});
test('abrupt writer process exit after real COMMIT is recovered by a reconstructed store/worker without a new mutation', async () => {
  const t=await writer.enter(input());
  const child=spawn(process.execPath,[fileURLToPath(new URL('./crash-child.mjs',import.meta.url))],
    {env:{...process.env,JNP_CRASH_TICKET:JSON.stringify(t)},windowsHide:true,stdio:'ignore'});
  const code=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});assert.equal(code,0);
  const reconstructed=store();assert.equal((await reconstructed.read(t.ticketId))!.state,'ACTIVE');
  await assert.rejects(reconstructed.enter({...input(),original:t.scope}));
  const worker=new ReconciliationWorker(workerStore,{workerId:'test:restarted',leaseMs:1000,retryMs:10,maxAttempts:3,batchSize:1},authorizedLookup);
  assert.equal((await worker.runOnce(new AbortController().signal)).settled,1);
  assert.equal((await reconstructed.read(t.ticketId))!.state,'COMMIT_CONFIRMED');
  assert.equal((await application.query('SELECT count(*)::int AS n FROM jnp_fixture_operations WHERE id=$1',[t.ticketId])).rows[0].n,1);
});
test('real monotonic clock and native verified HTTPS transport use existing exact wire; defaults never dispatch', async () => {
  const clock = new SystemClock(); const first = clock.monotonicMs(); assert.ok(clock.wallMs()>0); assert.ok(clock.monotonicMs()>=first);
  let requests=0;
  const reference = {callerIssuer:'urn:test:bff',audience:'MARKETPLACE',contextBinding:'real-transport',namespaceId:randomUUID(),epoch:randomUUID(),attemptComponent:randomUUID()};
  const server=createServer({key:readFileSync(join(c.directory,'server.key')),cert:readFileSync(join(c.directory,'server.crt'))},(req,res)=>{
    requests++;assert.equal(req.url,'/internal/v1/auth/login/admissions/cancel');let body='';req.on('data',chunk=>{body+=chunk;});req.on('end',()=>{
      const parsed=JSON.parse(body);assert.deepEqual(parsed.reference,reference);res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({...reference,status:'AUTH_ADMISSION_CANCELLED'}));
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const addr=server.address();if(!addr||typeof addr==='string')throw Error();
  const binding={...original().binding,contextBinding:reference.contextBinding,admission:{namespaceId:reference.namespaceId,epoch:reference.epoch,attemptComponent:reference.attemptComponent}};
  const claim={jobId:randomUUID(),fence:1,binding};
  const authorization={claim,localAction:'CANCEL_ADMISSION',registration:{action:'CANCEL_LOGIN',scope:'EXACT_ADMISSION',delegation:'INDEPENDENT_WORKER'},
    worker:{issuer:'urn:test:worker',subject:'worker1',serviceAudience:'urn:test:recovery',grantIssuer:'urn:test:grant-owner'},grantId:randomUUID(),grantVersion:1};
  try{
    const denied=await createNativeCancellationTransport();assert.equal((await denied.cancelAdmission(binding,authorization)).status,'RECOVERY_PENDING');assert.equal(requests,0);
    const port=await createNativeCancellationTransport({authOrigin:`https://localhost:${addr.port}`,timeoutMs:1000,assertionFor:async()=> 'synthetic.header.signature'});
    const outcome=await port.cancelAdmission(binding,authorization);assert.equal(outcome.status,'AUTH_ADMISSION_CANCELLED');assert.equal(requests,1);assert.equal(port.domainAttachmentReady,false);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
test('restore refuses retained unresolved work even if the aggregate counter is stale', async () => {
  const t = await writer.enter(input());
  try {
    await writerPool.query('UPDATE jnp_fence.control SET active=0 WHERE id=true'); // Explicit corruption fixture, never a recovery command.
    await assert.rejects(operator.transition({ ...config.scope, epoch: randomUUID(), revision: '2' }));
    assert.equal((await writer.read(t.ticketId))?.state, 'ACTIVE');
  } finally { await writerPool.query('UPDATE jnp_fence.control SET active=1 WHERE id=true'); await noStart(t); }
});
test('terminal fence proof rejects NULL and empty evidence rather than SQL UNKNOWN', async () => {
  const t = await writer.enter(input());
  try {
    for (const values of [['fixture-proof', null], ['', 'a'.repeat(64)]])
      await assert.rejects(writerPool.query("UPDATE jnp_fence.tickets SET state='ROLLBACK_CONFIRMED',evidence_id=$2,evidence_hash=$3 WHERE ticket_id=$1", [t.ticketId, ...values]),
        (e: unknown) => (e as { code: string }).code === '23514');
    assert.equal((await writer.read(t.ticketId))?.state, 'ACTIVE');
  } finally { await noStart(t); }
});
test('restore transition winning admission fences the old epoch and requires newly authorized scope', async () => {
  const old = { ...config.scope }, next = { ...old, incarnation: randomUUID(), epoch: randomUUID(), revision: '2' };
  const race=await Promise.allSettled([writer.enter(input()),operator.transition(next)]);
  assert.equal(race.filter(result=>result.status==='fulfilled').length,1);
  if(race[0].status==='fulfilled'){await noStart(race[0].value);await operator.transition(next);}
  await assert.rejects(writer.enter(input()));
  config.scope = next; // Explicit synthetic external authority advances; never read it from a restored app DB.
  const resumed = store(); const t = await resumed.enter(input());
  const evidence = { kind: 'ROLLBACK_CONFIRMED' as const, evidenceId: 'new-epoch-no-BEGIN:' + t.ticketId }; proofs.set(t.ticketId,evidence);
  await resumed.confirm(t,evidence,'test:driver');
  await assert.rejects(resumed.transition({ ...next, epoch: old.epoch, revision: '3' })); // Epochs never resurrect.
});
