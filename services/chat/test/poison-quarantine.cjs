// Synthetic authority only; disposable loopback PostgreSQL, no Redis/provider calls.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {ChatService}=require('../dist/chat');
const {QuarantinedRedactionRelay}=require('../dist/quarantined-redaction-relay');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function fixture(run,applyOptional=true){
 const url=new URL(process.env.CHAT_TEST_DATABASE_URL);
 assert.ok(['127.0.0.1','localhost'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_chat');
 const admin=new Pool({connectionString:url.href}),schema='poison_'+randomUUID().replaceAll('-','');let pool;
 try{
  await admin.query('CREATE SCHEMA '+schema);
  pool=new Pool({connectionString:url.href,options:'-c search_path='+schema});
  for(const name of ['001_chat.sql','002_read_and_moderation.sql','003_redaction_handoff.sql',...(applyOptional?['optional/004_redaction_retry.sql']:[])])await pool.query(readFileSync('migrations/'+name,'utf8'));
  const authority={async verify(){return {serviceId:'synthetic-poison',accountId:'worker'};},async requireConversation(_p,assignmentId){return {assignmentId,workerId:'worker',publisherId:'publisher'};},async requireModeration(){}};
  const chat=new ChatService(pool,authority),id=await chat.open('synthetic-poison');
  const messages=[];
  for(let i=0;i<2;i++){const m=await chat.send(id,randomUUID(),'Synthetic retained text');await chat.softDelete(id,m.sequence,randomUUID(),'POLICY');messages.push(m);}
  const due=async()=>pool.query("UPDATE chat_redaction_retry SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE quarantined_at IS NULL");
  await run({pool,id,messages,due});
 }finally{if(pool)await pool.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();}
}
test('default authority denies before acquiring a connection',async()=>{
 let calls=0;await assert.rejects(new QuarantinedRedactionRelay({async connect(){calls++;}}).runOnce(),{message:'Redaction relay unavailable'});assert.equal(calls,0);
});
test('three failures quarantine durably; backoff skips poison and healthy work progresses across restart',async()=>fixture(async({pool,messages,due})=>{
 let poisonCalls=0,healthyCalls=0;
 const publisher={assertReady(){},async publish(ref){if(ref.sequence===messages[0].sequence){poisonCalls++;throw Error('private raw payload');}healthyCalls++;}};
 let relay=new QuarantinedRedactionRelay(pool,publisher);
 assert.equal(await relay.runOnce(),'retry');
 let row=(await pool.query('SELECT *,next_attempt_at>clock_timestamp() AS future FROM chat_redaction_retry')).rows[0];
 assert.equal(row.attempts,1);assert.equal(row.failure_reason,'PUBLICATION_UNAVAILABLE');assert.ok(row.future);
 assert.equal(await relay.runOnce(),'published');assert.equal(healthyCalls,1);
 for(let i=2;i<=3;i++){await due();relay=new QuarantinedRedactionRelay(pool,publisher);assert.equal(await relay.runOnce(),i===3?'quarantined':'retry');if(i===2){const remaining=(await pool.query('SELECT EXTRACT(EPOCH FROM next_attempt_at-clock_timestamp())::float AS seconds FROM chat_redaction_retry WHERE sequence=$1',[messages[0].sequence])).rows[0].seconds;assert.ok(remaining>1&&remaining<=2);}}
 relay=new QuarantinedRedactionRelay(pool,publisher);assert.equal(await relay.runOnce(),'idle');assert.equal(poisonCalls,3);
 row=(await pool.query('SELECT * FROM chat_redaction_retry WHERE sequence=$1',[messages[0].sequence])).rows[0];
 assert.equal(row.attempts,3);assert.ok(row.quarantined_at);assert.ok(row.last_attempt_at);assert.equal(row.failure_reason,'PUBLICATION_UNAVAILABLE');
 assert.equal((await pool.query('SELECT published_at FROM chat_redaction_handoff WHERE sequence=$1',[messages[0].sequence])).rows[0].published_at,null);
 await assert.rejects(pool.query('UPDATE chat_redaction_retry SET quarantined_at=NULL WHERE sequence=$1',[messages[0].sequence]));
 await assert.rejects(pool.query('DELETE FROM chat_redaction_retry'));await assert.rejects(pool.query('TRUNCATE chat_redaction_retry'));
 assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff')).rows[0].n,2);
}));
test('concurrent workers cannot publish the same live claim',async()=>fixture(async({pool})=>{
 const entered=deferred(),resume=deferred();let calls=0;
 const publisher={assertReady(){},async publish(){calls++;if(calls===1){entered.resolve();await resume.promise;}}};
 const a=new QuarantinedRedactionRelay(pool,publisher),b=new QuarantinedRedactionRelay(pool,publisher);
 const pending=a.runOnce();await entered.promise;
 try{assert.equal(await b.runOnce(),'published');assert.equal(await b.runOnce(),'idle');}finally{resume.resolve();}
 assert.equal(await pending,'published');assert.equal(calls,2);
 assert.equal(await b.runOnce(),'idle');
}));
test('malformed reference quarantines without publication and cannot block healthy rows',async()=>fixture(async({pool,id})=>{
 // Corrupt upstream fixture input: original moderation/handoff reference is retained.
 await pool.query("INSERT INTO chat_message(conversation_id,sequence,sender_id,request_id,body) OVERRIDING SYSTEM VALUE VALUES($1,-1,'worker',$2,'Synthetic malformed fixture')",[id,randomUUID()]);
 await pool.query("INSERT INTO chat_message_deletion(conversation_id,sequence,service_id,actor_id,request_id,reason) VALUES($1,-1,'synthetic-poison','worker',$2,'POLICY')",[id,randomUUID()]);
 let calls=0;const relay=new QuarantinedRedactionRelay(pool,{assertReady(){},async publish(){calls++;}});
 assert.equal(await relay.runOnce(),'quarantined');assert.equal(calls,0);
 const row=(await pool.query('SELECT * FROM chat_redaction_retry WHERE sequence=-1')).rows[0];
 assert.equal(row.failure_reason,'INVALID_REFERENCE');assert.equal(row.attempts,1);assert.ok(row.quarantined_at);
 assert.equal(await relay.runOnce(),'published');assert.equal(await relay.runOnce(),'published');assert.equal(await relay.runOnce(),'idle');
}));
test('process loss after durable reservation exhausts bounded attempts without silent drop',async()=>fixture(async({pool,due})=>{
 let publications=0;
 const publisher={assertReady(){},async publish(){publications++;}};
 // Simulate a process that committed each reservation and died before completion.
 for(let attempt=1;attempt<=3;attempt++){
  let commits=0;const wrapped={async connect(){const client=await pool.connect();return {async query(sql,args){const r=await client.query(sql,args);if(sql==='COMMIT'&&++commits===1)throw Error('synthetic lost claim ACK');return r;},release(discard){client.release(discard);}};}};
  await assert.rejects(new QuarantinedRedactionRelay(wrapped,publisher).runOnce());await due();
 }
 const restarted=new QuarantinedRedactionRelay(pool,publisher);
 assert.equal(await restarted.runOnce(),'quarantined');assert.equal(publications,0);
 const row=(await pool.query('SELECT * FROM chat_redaction_retry')).rows[0];assert.equal(row.attempts,3);assert.equal(row.failure_reason,'LEASE_EXPIRED');assert.ok(row.quarantined_at);
 assert.equal(await restarted.runOnce(),'published');
}));
for(const committed of [false,true])test('lost settlement ACK reconciles original custody after '+(committed?'commit':'abort'),async()=>fixture(async({pool,due})=>{
 let commits=0,calls=0,original;
 const publisher={assertReady(){},async publish(ref){calls++;original??=ref;assert.deepEqual(ref,original);}};
 const wrapped={async connect(){const c=await pool.connect();return {async query(sql,args){if(sql==='COMMIT'&&++commits===2){await c.query(committed?'COMMIT':'ROLLBACK');throw Error('synthetic settlement ACK lost');}return c.query(sql,args);},release(discard){c.release(discard);}};}};
 await assert.rejects(new QuarantinedRedactionRelay(wrapped,publisher).runOnce());
 const first=(await pool.query('SELECT * FROM chat_redaction_retry')).rows[0];assert.equal(first.attempts,1);
 if(!committed)await due();
 // A fresh instance consults original-reference state. Only the first ref is compared.
 const replay={assertReady(){},async publish(ref){if(ref.sequence===original.sequence){calls++;assert.deepEqual(ref,original);}}};
 const restarted=new QuarantinedRedactionRelay(pool,replay);
 assert.equal(await restarted.runOnce(),'published');assert.equal(calls,committed?1:2);
 assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff')).rows[0].n,2);
}));
test('revocation during publication leaves durable claim pending without false settlement',async()=>fixture(async({pool,due})=>{
 let allowed=true;
 const publisher={assertReady(){assert.ok(allowed,'synthetic denied');},async publish(){allowed=false;}};
 await assert.rejects(new QuarantinedRedactionRelay(pool,publisher).runOnce(),{message:'Redaction relay unavailable'});
 const row=(await pool.query('SELECT * FROM chat_redaction_retry')).rows[0];assert.equal(row.attempts,1);assert.equal(row.quarantined_at,null);
 assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NOT NULL')).rows[0].n,0);
 await due();allowed=true;
 assert.equal(await new QuarantinedRedactionRelay(pool,{assertReady(){},async publish(){}}).runOnce(),'published');
}));
test('missing optional migration denies publication without changing original custody',async()=>fixture(async({pool})=>{
 let calls=0;await assert.rejects(new QuarantinedRedactionRelay(pool,{assertReady(){},async publish(){calls++;}}).runOnce(),{message:'Redaction relay unavailable'});
 assert.equal(calls,0);assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n,2);
},false));
test('authority revoked during observed settlement row-lock wait prevents publication settlement',async()=>fixture(async({pool,id,messages})=>{
 const locker=await pool.connect(),entered=deferred();let allowed=true,pending;
 try{
  await locker.query('BEGIN');
  const pid=(await locker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const publisher={assertReady(){assert.ok(allowed);},async publish(){await locker.query('SELECT 1 FROM chat_redaction_handoff WHERE conversation_id=$1 AND sequence=$2 FOR UPDATE',[id,messages[0].sequence]);entered.resolve();}};
  pending=new QuarantinedRedactionRelay(pool,publisher).runOnce();const denied=assert.rejects(pending,{message:'Redaction relay unavailable'});
  await entered.promise;const end=Date.now()+3000;
  for(;;){const n=(await pool.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',[pid])).rows[0].n;if(n)break;assert.ok(Date.now()<end,'exact settlement wait required');await new Promise(r=>setTimeout(r,10));}
  allowed=false;await locker.query('COMMIT');await denied;
  assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NOT NULL')).rows[0].n,0);
  assert.equal((await pool.query('SELECT attempts FROM chat_redaction_retry')).rows[0].attempts,1);
 }finally{await locker.query('ROLLBACK').catch(()=>{});locker.release();if(pending)await pending.catch(()=>{});}
}));
for(const rejectLate of [false,true])test('timed out publication retains durable claim and ignores late '+(rejectLate?'rejection':'resolve'),async()=>fixture(async({pool})=>{
 const entered=deferred();let release,fail,calls=0;
 const held=new Promise((resolve,reject)=>{release=resolve;fail=reject;});
 const relay=new QuarantinedRedactionRelay(pool,{assertReady(){},async publish(){calls++;entered.resolve();await held;}});
 const pending=relay.runOnce();const rejected=assert.rejects(pending,{message:'Redaction relay unavailable'});await entered.promise;await rejected;
 await assert.rejects(relay.runOnce());assert.equal(calls,1);
 let row=(await pool.query('SELECT * FROM chat_redaction_retry')).rows[0];assert.equal(row.attempts,1);assert.equal(row.quarantined_at,null);
 if(rejectLate)fail(Error('private synthetic payload'));else release();
 await new Promise(r=>setImmediate(r));
 row=(await pool.query('SELECT * FROM chat_redaction_retry')).rows[0];assert.equal(row.attempts,1);
 assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NOT NULL')).rows[0].n,0);
}));
