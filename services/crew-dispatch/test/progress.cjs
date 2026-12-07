// Synthetic identities, invitation states and assignment observations only.
require('reflect-metadata');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {ForbiddenException}=require('@nestjs/common');
const {CrewProgress}=require('../dist/progress');
const {CrewStaffing}=require('../dist/staffing');
const {CrewAssignments}=require('../dist/assignments');
const {CrewModule}=require('../dist/crew.module');
const status=code=>error=>error.getStatus()===code;

test('owner batch progress with PostgreSQL',async t=>{
  const url=new URL(process.env.CREW_TEST_DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_crew_test');
  const schema='crew_progress_'+randomUUID().replaceAll('-','');
  const bootstrap=new Pool({connectionString:url.toString()});
  await bootstrap.query('CREATE SCHEMA '+schema);await bootstrap.end();
  const pool=new Pool({connectionString:url.toString(),options:'-c search_path='+schema});
  try{
    for(const file of ['001_staffing.sql','002_crews.sql','003_assignment_coordination.sql'])await pool.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
    const owner=randomUUID(),other=randomUUID(),requestId=randomUUID(),roleId=randomUUID();let denied=null;
    const authority={async resolve(accountId){return {callerScope:'synthetic',accountId};},async require(_proof,action){if(action===denied)throw new ForbiddenException();}};
    const progress=new CrewProgress(pool,authority),staffing=new CrewStaffing(pool,authority);
    await staffing.mutate(owner,randomUUID(),{action:'CREATE',requestId,shiftId:randomUUID(),shiftRevision:'synthetic',roles:[{id:roleId,name:'Synthetic role',quantity:6}]});
    const invite=async workers=>staffing.mutate(owner,randomUUID(),{action:'INVITE',requestId,roleId,workerIds:workers,expectedRevision:(await staffing.summary(owner,requestId)).revision,expiresAt:new Date(Date.now()+3600000).toISOString()});
    await t.test('default module denies; limits and identifiers are validated before authority',async()=>{
      const provider=CrewModule.withPool(pool).providers.find(p=>p.provide===CrewProgress);
      await assert.rejects(()=>provider.useFactory().batches(owner,requestId),status(503));
      for(const page of [{limit:0},{limit:51},{limit:1.5},{limit:null},{afterBatchId:'bad'},{offset:1},[]])await assert.rejects(()=>progress.batches(owner,requestId,page),status(400));
      await assert.rejects(()=>progress.batch(owner,requestId,'bad'),status(400));
      const failPool={async connect(){throw Error('private diagnostics');}};
      await assert.rejects(()=>new CrewProgress(failPool,authority).batches(owner,requestId),e=>e.getStatus()===503&&!JSON.stringify(e.getResponse()).includes('private'));
    });
    await t.test('empty pool returns an empty page; foreign owners and unknown requests disclose nothing',async()=>{
      assert.deepEqual((await progress.batches(owner,requestId)).batches,[]);
      assert.equal((await progress.batches(owner,requestId)).nextAfterBatchId,null);
      await assert.rejects(()=>progress.batches(other,requestId),status(403));
      await assert.rejects(()=>progress.batches(owner,randomUUID()),status(403));
      await assert.rejects(()=>progress.batch(owner,requestId,randomUUID()),status(404));
    });
    const workers=Array.from({length:10},()=>randomUUID());const batch=await invite(workers);
    const invitations=new Map(batch.invitations.map(i=>[i.workerId,i.invitationId]));
    for(let i=0;i<6;i++)await staffing.mutate(workers[i],randomUUID(),{action:'ACCEPT',requestId,invitationId:invitations.get(workers[i])});
    await staffing.mutate(workers[6],randomUUID(),{action:'DECLINE',requestId,invitationId:invitations.get(workers[6])});
    await staffing.mutate(owner,randomUUID(),{action:'CANCEL_INVITATION',requestId,invitationId:invitations.get(workers[7])});
    await pool.query("UPDATE crew_invitation SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[invitations.get(workers[8])]);
    await staffing.mutate(owner,randomUUID(),{action:'EXPIRE',requestId});
    await pool.query("UPDATE crew_invitation SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[invitations.get(workers[9])]);
    const observed=['PREPARED','PENDING','UNKNOWN','CONFIRMED','REJECTED'];
    for(let i=1;i<6;i++){
      const desired=observed[i-1];
      const assignments=new CrewAssignments(pool,authority,{async submit(work){return desired==='CONFIRMED'?{work,status:desired,confirmation:{assignmentId:randomUUID(),contractId:randomUUID(),assignmentRevision:'synthetic-1',acceptedContractRevision:'synthetic-2'}}:{work,status:desired};}});
      const operationId=randomUUID();await assignments.prepare(owner,operationId,requestId,invitations.get(workers[i]));
      if(desired!=='PREPARED')await assignments.process(owner,operationId);
    }
    await t.test('partial batch reports stored invitation and assignment states distinctly without mutation',async()=>{
      const before=(await pool.query('SELECT count(*)::int n FROM crew_operation')).rows[0].n;
      const detail=await progress.batch(owner,requestId,batch.batchId);
      assert.equal(detail.total,10);
      assert.deepEqual(detail.invitations,{INVITED:1,ACCEPTED_PENDING_ASSIGNMENT:6,DECLINED:1,EXPIRED:1,CANCELLED:1});
      assert.deepEqual(detail.assignments,{NOT_PREPARED:1,PREPARED:1,PENDING:1,UNKNOWN:1,CONFIRMED:1,REJECTED:1});
      assert.equal(detail.expiryElapsed,1);assert.equal(detail.recipients.find(r=>r.workerId===workers[9]).invitationState,'INVITED');
      assert.equal((await staffing.summary(owner,requestId)).roles[0].unfilled,0);
      assert.equal((await pool.query('SELECT count(*)::int n FROM crew_operation')).rows[0].n,before);
      assert.equal((await pool.query('SELECT state FROM crew_invitation WHERE id=$1',[invitations.get(workers[9])])).rows[0].state,'INVITED');
    });
    await t.test('recipient projection is deterministic and omits internal identities and receipts',async()=>{
      const detail=await progress.batch(owner,requestId,batch.batchId);
      assert.deepEqual(detail.recipients.map(r=>r.workerId),[...workers].sort());
      for(const recipient of detail.recipients)assert.deepEqual(Object.keys(recipient).sort(),['assignmentState','expiresAt','expiryElapsed','invitationId','invitationState','roleId','workerId']);
      const page=await progress.batches(owner,requestId);
      assert.equal(page.batches[0].batchId,batch.batchId);assert.deepEqual(page.batches[0].assignments,detail.assignments);
      assert.ok(!JSON.stringify(page).includes('workerId'));assert.ok(!JSON.stringify(detail).includes('callerScope'));
    });
    await t.test('keyset pages traverse existing batches and remain scoped to the selected request',async()=>{
      const all=[batch.batchId];for(let i=0;i<3;i++)all.push((await invite([randomUUID()])).batchId);
      all.sort();const first=await progress.batches(owner,requestId,{limit:2});
      assert.deepEqual(first.batches.map(b=>b.batchId),all.slice(0,2));assert.equal(first.nextAfterBatchId,all[1]);
      const second=await progress.batches(owner,requestId,{limit:2,afterBatchId:first.nextAfterBatchId});
      assert.deepEqual(second.batches.map(b=>b.batchId),all.slice(2));assert.equal(second.nextAfterBatchId,null);
      const end=await progress.batches(owner,requestId,{afterBatchId:'ffffffff-ffff-ffff-ffff-ffffffffffff'});assert.deepEqual(end.batches,[]);
      const unrelated=randomUUID();await staffing.mutate(owner,randomUUID(),{action:'CREATE',requestId:unrelated,shiftId:randomUUID(),shiftRevision:'synthetic',roles:[{id:randomUUID(),name:'Synthetic',quantity:1}]});
      await assert.rejects(()=>progress.batch(owner,unrelated,batch.batchId),status(404));
      assert.deepEqual((await progress.batches(owner,unrelated,{afterBatchId:batch.batchId})).batches,[]);
    });
    await t.test('read and each disclosure grant deny the entire projection independently',async()=>{
      for(const action of ['READ_BATCH_PROGRESS','DISCLOSE_BATCH_PROGRESS','DISCLOSE_ASSIGNMENT']){
        denied=action;await assert.rejects(()=>progress.batches(owner,requestId),status(403));
        await assert.rejects(()=>progress.batch(owner,requestId,batch.batchId),status(403));
        await assert.rejects(()=>progress.batch(owner,requestId,randomUUID()),status(403));
      }
      denied=null;
      let disclosures=0;
      const changing=new CrewProgress(pool,{resolve:authority.resolve,async require(_proof,action){if(action==='DISCLOSE_BATCH_PROGRESS'&&++disclosures===2)throw new ForbiddenException();}});
      await assert.rejects(()=>changing.batch(owner,requestId,batch.batchId),status(403));assert.equal(disclosures,2);
    });
    await t.test('reads wait for the request writer and return only the committed progress',async()=>{
      const writer=await pool.connect();let pending;
      try{
        await writer.query('BEGIN');await writer.query('SELECT id FROM crew_staffing_request WHERE id=$1 FOR UPDATE',[requestId]);
        await writer.query("UPDATE crew_invitation SET state='EXPIRED' WHERE id=$1",[invitations.get(workers[9])]);
        await writer.query('UPDATE crew_staffing_request SET revision=revision+1 WHERE id=$1',[requestId]);
        pending=progress.batch(owner,requestId,batch.batchId);
        // Wait for PostgreSQL to report the actual blocked read, not an elapsed-time assertion.
        let waiting=false;
        for(let i=0;i<100&&!waiting;i++){
          const active=await pool.query("SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE 'SELECT owner_id,revision FROM crew_staffing_request%' AND query_start>transaction_timestamp()-interval '1 minute'");
          waiting=active.rowCount>0;if(!waiting)await new Promise(r=>setTimeout(r,5));
        }
        assert.equal(waiting,true);await writer.query('COMMIT');
        const result=await pending;assert.equal(result.expiryElapsed,0);assert.equal(result.invitations.EXPIRED,2);
        assert.equal(result.requestRevision,(await staffing.summary(owner,requestId)).revision);
      }finally{await writer.query('ROLLBACK');writer.release();if(pending)await pending.catch(()=>{});}
    });
    await t.test('cancelled request history remains readable under current owner authority',async()=>{
      const id=randomUUID(),role=randomUUID();await staffing.mutate(owner,randomUUID(),{action:'CREATE',requestId:id,shiftId:randomUUID(),shiftRevision:'synthetic',roles:[{id:role,name:'Synthetic',quantity:1}]});
      const b=await staffing.mutate(owner,randomUUID(),{action:'INVITE',requestId:id,roleId:role,workerIds:[randomUUID()],expectedRevision:1,expiresAt:new Date(Date.now()+3600000).toISOString()});
      await staffing.mutate(owner,randomUUID(),{action:'CANCEL_REQUEST',requestId:id});
      assert.equal((await progress.batch(owner,id,b.batchId)).invitations.CANCELLED,1);
    });
  }finally{await pool.end();}
});
