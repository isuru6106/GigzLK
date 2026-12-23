// Synthetic identities, shifts and assignment receipts. No live authority or transport.
require('reflect-metadata');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {ForbiddenException}=require('@nestjs/common');
const {CrewAssignments,AssignmentTransport}=require('../dist/assignments');
const {CrewStaffing}=require('../dist/staffing');
const {CrewModule}=require('../dist/crew.module');
const status=code=>error=>error.getStatus()===code;
const confirmation=work=>({work,status:'CONFIRMED',confirmation:{assignmentId:randomUUID(),contractId:randomUUID(),assignmentRevision:'synthetic-1',acceptedContractRevision:'synthetic-2'}});

test('durable assignment coordination with PostgreSQL',async t=>{
  const url=new URL(process.env.CREW_TEST_DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_crew_test');
  const schema='crew_assignment_'+randomUUID().replaceAll('-','');
  const bootstrap=new Pool({connectionString:url.toString()});
  await bootstrap.query('CREATE SCHEMA '+schema);await bootstrap.end();
  const pool=new Pool({connectionString:url.toString(),options:'-c search_path='+schema});
  try{
    for(const file of ['001_staffing.sql','002_crews.sql','003_assignment_coordination.sql'])await pool.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
    const owner=randomUUID(),worker=randomUUID();let denied;
    const authority={async resolve(accountId){return {callerScope:'synthetic',accountId};},async require(_proof,action){if(action===denied)throw new ForbiddenException();}};
    const staffing=new CrewStaffing(pool,authority);
    async function fixture(accept=true){
      const requestId=randomUUID(),roleId=randomUUID(),operationId=randomUUID();
      await staffing.mutate(owner,randomUUID(),{action:'CREATE',requestId,shiftId:randomUUID(),shiftRevision:'synthetic-shift-1',roles:[{id:roleId,name:'Synthetic',quantity:1}]});
      const batch=await staffing.mutate(owner,randomUUID(),{action:'INVITE',requestId,expectedRevision:1,roleId,workerIds:[worker],expiresAt:new Date(Date.now()+3600000).toISOString()});
      const invitationId=batch.invitations[0].invitationId;
      if(accept)await staffing.mutate(worker,randomUUID(),{action:'ACCEPT',requestId,invitationId});
      return {requestId,invitationId,operationId};
    }
    const prepare=(service,f)=>service.prepare(owner,f.operationId,f.requestId,f.invitationId);
    const row=async f=>(await pool.query('SELECT * FROM crew_assignment_operation WHERE operation_id=$1',[f.operationId])).rows[0];
    const expire=async f=>pool.query("UPDATE crew_assignment_operation SET lease_expires_at=clock_timestamp()-interval '1 second',revision=revision+1 WHERE operation_id=$1",[f.operationId]);
    await t.test('default runtime and transport deny; malformed identifiers fail',async()=>{
      const f=await fixture();
      const provider=CrewModule.withPool(pool).providers.find(p=>p.provide===CrewAssignments);
      await assert.rejects(()=>prepare(provider.useFactory(),f),status(503));
      await assert.rejects(()=>new AssignmentTransport().submit({}),status(503));
      await assert.rejects(()=>new CrewAssignments(pool,authority).prepare(owner,'bad',f.requestId,f.invitationId),status(400));
    });
    await t.test('accepted owner reservation, exact retries and one immutable operation per invitation',async()=>{
      const service=new CrewAssignments(pool,authority),f=await fixture(false);
      await assert.rejects(()=>prepare(service,f),status(409));
      await staffing.mutate(worker,randomUUID(),{action:'ACCEPT',requestId:f.requestId,invitationId:f.invitationId});
      await assert.rejects(()=>service.prepare(worker,f.operationId,f.requestId,f.invitationId),status(403));
      const results=await Promise.all([prepare(service,f),prepare(service,f)]);assert.deepEqual(...results);
      await assert.rejects(()=>prepare(service,{...f,operationId:randomUUID()}),status(409));
      await assert.rejects(()=>prepare(service,{...f,invitationId:randomUUID()}),status(409));
      await assert.rejects(()=>pool.query('UPDATE crew_assignment_operation SET work=$1,revision=revision+1 WHERE operation_id=$2',[{},f.operationId]),/Invalid assignment/);
    });
    await t.test('prepare disclosure denial rolls back operation, audit and history',async()=>{
      const service=new CrewAssignments(pool,authority),f=await fixture();denied='DISCLOSE_ASSIGNMENT';
      await assert.rejects(()=>prepare(service,f),status(403));denied=null;
      assert.equal(await row(f),undefined);
      assert.equal((await pool.query('SELECT 1 FROM crew_operation WHERE operation_id=$1',[f.operationId])).rowCount,0);
    });
    await t.test('submission starts after committed claim and confirmation changes staffing counts',async()=>{
      const f=await fixture();let submits=0;
      const service=new CrewAssignments(pool,authority,{async submit(work){submits++;const saved=await row(f);assert.equal(saved.status,'UNKNOWN');assert.equal(saved.attempted,true);assert.deepEqual(saved.work,work);return confirmation(work);}});
      await prepare(service,f);const result=await service.process(owner,f.operationId);assert.equal(result.status,'CONFIRMED');
      assert.equal((await service.process(owner,f.operationId)).status,'CONFIRMED');assert.equal(submits,1);
      const summary=await staffing.summary(owner,f.requestId);assert.equal(summary.assignmentConfirmed,true);
      assert.deepEqual([summary.roles[0].reserved,summary.roles[0].assigned,summary.roles[0].unfilled],[0,1,0]);
      await assert.rejects(()=>pool.query('DELETE FROM crew_assignment_history WHERE operation_id=$1',[f.operationId]),/immutable|history/i);
    });
    await t.test('lost submission response and absent lookup remain uncertain without resubmission or capacity release',async()=>{
      const f=await fixture();let submits=0,lookups=0;
      const service=new CrewAssignments(pool,authority,{async submit(){submits++;throw Error('lost response');},async lookup(){lookups++;return null;}});
      await prepare(service,f);assert.equal((await service.process(owner,f.operationId)).status,'UNKNOWN');
      assert.equal((await service.process(owner,f.operationId)).status,'UNKNOWN');assert.equal(submits,1);assert.equal(lookups,1);
      assert.equal((await staffing.summary(owner,f.requestId)).roles[0].reserved,1);
      await assert.rejects(()=>prepare(service,{...f,operationId:randomUUID()}),status(409));
    });
    await t.test('pending reconciles original identity; rejection also preserves reservations',async()=>{
      for(const first of ['PENDING','REJECTED']){
        const f=await fixture();let submits=0,lookups=0;
        const service=new CrewAssignments(pool,authority,{async submit(work){submits++;return {work,status:first};},async lookup(work){lookups++;return confirmation(work);}});
        await prepare(service,f);assert.equal((await service.process(owner,f.operationId)).status,first);
        assert.equal((await service.process(owner,f.operationId)).status,first==='PENDING'?'CONFIRMED':'REJECTED');
        assert.equal(submits,1);assert.equal(lookups,first==='PENDING'?1:0);
        if(first==='REJECTED')assert.equal((await staffing.summary(owner,f.requestId)).roles[0].reserved,1);
      }
    });
    await t.test('mismatched work and malformed receipts cannot confirm assignment',async()=>{
      for(const corrupt of [w=>({...confirmation(w),work:{...w,workerId:randomUUID()}}),w=>({...confirmation(w),confirmation:{assignmentId:'invalid'}})]){
        const f=await fixture(),service=new CrewAssignments(pool,authority,{async submit(work){return corrupt(work);}});
        await prepare(service,f);assert.equal((await service.process(owner,f.operationId)).status,'UNKNOWN');
      }
      const shared=confirmation({}).confirmation;
      const service=new CrewAssignments(pool,authority,{async submit(work){return {work,status:'CONFIRMED',confirmation:shared};}});
      const first=await fixture(),second=await fixture();await prepare(service,first);await prepare(service,second);
      assert.equal((await service.process(owner,first.operationId)).status,'CONFIRMED');
      await assert.rejects(()=>service.process(owner,second.operationId),status(503));
      assert.equal((await row(second)).status,'UNKNOWN');
      assert.equal((await staffing.summary(owner,second.requestId)).roles[0].reserved,1);
    });
    await t.test('active lease excludes competitors and expired worker cannot overwrite recovery',async()=>{
      const f=await fixture();let release,started;const gate=new Promise(r=>release=r),entered=new Promise(r=>started=r);
      const service=new CrewAssignments(pool,authority,{async submit(work){started();await gate;return confirmation(work);},async lookup(work){return confirmation(work);}});
      await prepare(service,f);const slow=service.process(owner,f.operationId);await entered;
      await assert.rejects(()=>service.process(owner,f.operationId),status(409));
      await expire(f);const recovered=await service.process(owner,f.operationId);assert.equal(recovered.status,'CONFIRMED');
      const failed=assert.rejects(()=>slow,status(409));release();await failed;
      assert.deepEqual(await service.inspect(owner,f.operationId),recovered);
    });
    await t.test('dispatch and result authority denial fail closed; disclosure denial preserves recorded receipt',async()=>{
      const f=await fixture();let calls=0;
      const service=new CrewAssignments(pool,authority,{async submit(work){calls++;return confirmation(work);}});
      await prepare(service,f);denied='DISPATCH_ASSIGNMENT';await assert.rejects(()=>service.process(owner,f.operationId),status(403));
      assert.equal(calls,0);assert.equal((await row(f)).attempted,false);denied='DISCLOSE_ASSIGNMENT';
      await assert.rejects(()=>service.process(owner,f.operationId),status(403));denied=null;
      assert.equal((await service.inspect(owner,f.operationId)).status,'CONFIRMED');
      const next=await fixture();const blocked=new CrewAssignments(pool,authority,{async submit(work){return confirmation(work);},async lookup(work){return confirmation(work);}});
      await prepare(blocked,next);denied='RECORD_ASSIGNMENT_OUTCOME';await assert.rejects(()=>blocked.process(owner,next.operationId),status(403));denied=null;
      assert.equal((await row(next)).status,'UNKNOWN');await expire(next);
      assert.equal((await blocked.process(owner,next.operationId)).status,'CONFIRMED');
    });
    await t.test('lost claim commit response prevents submission and requires lookup after lease recovery',async()=>{
      const f=await fixture();let submits=0,lookups=0;
      const transport={async submit(work){submits++;return confirmation(work);},async lookup(){lookups++;return null;}};
      const service=new CrewAssignments(pool,authority,transport);await prepare(service,f);
      const uncertainPool={async connect(){const tx=await pool.connect();return {release:()=>tx.release(),async query(sql,args){const result=await tx.query(sql,args);if(sql==='COMMIT')throw Error('lost commit acknowledgement');return result;}};}};
      await assert.rejects(()=>new CrewAssignments(uncertainPool,authority,transport).process(owner,f.operationId),status(503));
      assert.equal(submits,0);assert.equal((await row(f)).attempted,true);await expire(f);
      assert.equal((await service.process(owner,f.operationId)).status,'UNKNOWN');assert.equal(submits,0);assert.equal(lookups,1);
    });
    await t.test('lost outcome commit acknowledgement recovers saved confirmation without another transport call',async()=>{
      const f=await fixture();let commits=0,calls=0;
      const transport={async submit(work){calls++;return confirmation(work);}};
      const service=new CrewAssignments(pool,authority,transport);await prepare(service,f);
      const uncertainPool={async connect(){const tx=await pool.connect();return {release:()=>tx.release(),async query(sql,args){const result=await tx.query(sql,args);if(sql==='COMMIT'&&++commits===2)throw Error('lost result commit acknowledgement');return result;}};}};
      await assert.rejects(()=>new CrewAssignments(uncertainPool,authority,transport).process(owner,f.operationId),status(503));
      assert.equal((await service.process(owner,f.operationId)).status,'CONFIRMED');assert.equal(calls,1);
    });
    await t.test('changed persisted role, shift or cancelled state blocks unattempted dispatch',async()=>{
      for(const mode of ['role','shift','state']){
        const f=await fixture();let calls=0;const service=new CrewAssignments(pool,authority,{async submit(work){calls++;return confirmation(work);}});await prepare(service,f);
        if(mode==='role')await pool.query("UPDATE crew_staffing_request SET roles='[]'::jsonb WHERE id=$1",[f.requestId]);
        if(mode==='shift')await pool.query("UPDATE crew_staffing_request SET shift_revision='new-shift-revision' WHERE id=$1",[f.requestId]);
        if(mode==='state')await pool.query("UPDATE crew_staffing_request SET state='CANCELLED' WHERE id=$1",[f.requestId]);
        await assert.rejects(()=>service.process(owner,f.operationId),status(mode==='state'?409:403));assert.equal(calls,0);assert.equal((await row(f)).attempted,false);assert.equal((await row(f)).revision,1);
      }
    });
    await t.test('expired, revoked and wrong-role authority never claims or submits',async()=>{
      for(const mode of ['expired','revoked','role']){
        const f=await fixture();let calls=0;
        const service=new CrewAssignments(pool,authority,{async submit(work){calls++;return confirmation(work);}});await prepare(service,f);
        // Explicit independent grant-policy fixture, never installed at startup.
        const grant={expiresAt:Date.now()+10000,revoked:false,role:'PUBLISHER'};
        if(mode==='expired')grant.expiresAt=Date.now()-1;if(mode==='revoked')grant.revoked=true;if(mode==='role')grant.role='WORKER';
        const scoped={...authority,async require(proof,action,resource,tx){if(proof!==owner||grant.expiresAt<=Date.now()||grant.revoked||grant.role!=='PUBLISHER'||resource!==f.requestId)throw new ForbiddenException();return authority.require(proof,action,resource,tx);}};
        await assert.rejects(()=>new CrewAssignments(pool,scoped,{async submit(){calls++;}}).process(owner,f.operationId),status(403));
        assert.equal(calls,0);assert.equal((await row(f)).attempted,false);assert.equal((await row(f)).revision,1);
      }
    });
    await t.test('cross-account, cross-request and unaccepted state deny without handoff writes',async()=>{
      const service=new CrewAssignments(pool,authority),a=await fixture(),b=await fixture(false);
      await assert.rejects(()=>service.prepare(owner,a.operationId,a.requestId,b.invitationId),status(409));assert.equal(await row(a),undefined);
      await assert.rejects(()=>prepare(service,b),status(409));assert.equal(await row(b),undefined);
      await prepare(service,a);await assert.rejects(()=>service.process(worker,a.operationId),status(403));assert.equal((await row(a)).attempted,false);
      const deniedAuthority={...authority,async require(){return false;}};
      await assert.rejects(()=>new CrewAssignments(pool,deniedAuthority).process(owner,a.operationId),status(503));assert.equal((await row(a)).attempted,false);
    });
    await t.test('revocation while waiting for invitation lock rolls preparation back',async()=>{
      const f=await fixture(),holder=await pool.connect(),application='crew_wait_'+randomUUID().replaceAll('-','');
      await holder.query('BEGIN');await holder.query('SELECT id FROM crew_invitation WHERE id=$1 FOR UPDATE',[f.invitationId]);
      const waitingPool={async connect(){const tx=await pool.connect();await tx.query("SELECT set_config('application_name',$1,false)",[application]);return tx;}};
      const service=new CrewAssignments(waitingPool,authority);const attempted=prepare(service,f);const failed=assert.rejects(()=>attempted,status(403));
      try{let blocked=false;for(let i=0;i<100;i++){const r=await pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[application]);if(r.rows.length){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true);denied='PREPARE_ASSIGNMENT';await holder.query('COMMIT');await failed;assert.equal(await row(f),undefined);assert.equal((await pool.query('SELECT 1 FROM crew_operation WHERE operation_id=$1',[f.operationId])).rowCount,0);}finally{denied=null;await holder.query('ROLLBACK');holder.release();}
    });
    await t.test('final authority failure after inserts rolls back all prepare records',async()=>{
      const f=await fixture();let checks=0;
      const final={...authority,async require(proof,action,...rest){if(action==='PREPARE_ASSIGNMENT'&&++checks===3)throw new ForbiddenException();return authority.require(proof,action,...rest);}};
      await assert.rejects(()=>prepare(new CrewAssignments(pool,final),f),status(403));assert.equal(await row(f),undefined);
      for(const table of ['crew_operation','crew_audit','crew_assignment_history'])assert.equal((await pool.query('SELECT 1 FROM '+table+' WHERE operation_id=$1',[f.operationId])).rowCount,0);
    });
    await t.test('timed out submit and late receipt retain original UNKNOWN and retry lookup only',async()=>{
      const f=await fixture();let release,calls=0,lookups=0;const transport={async submit(work){calls++;return new Promise(r=>{release=()=>r(confirmation(work));});},async lookup(){lookups++;return null;}};
      const service=new CrewAssignments(pool,authority,transport,20);await prepare(service,f);assert.equal((await service.process(owner,f.operationId)).status,'UNKNOWN');
      release();await new Promise(r=>setImmediate(r));assert.equal((await row(f)).status,'UNKNOWN');assert.equal((await row(f)).confirmation,null);
      assert.equal((await service.process(owner,f.operationId)).status,'UNKNOWN');assert.equal(calls,1);assert.equal(lookups,1);
    });
    await t.test('revision exhaustion denies dispatch before a transport call',async()=>{
      const f=await fixture();let calls=0;const service=new CrewAssignments(pool,authority,{async submit(){calls++;}});
      await prepare(service,f);
      // Synthetic exhaustion fixture in this test's private schema. Restore the guard before exercising behavior.
      await pool.query('ALTER TABLE crew_assignment_operation DISABLE TRIGGER crew_assignment_identity_immutable');
      try{await pool.query('UPDATE crew_assignment_operation SET revision=2147483646 WHERE operation_id=$1',[f.operationId]);}
      finally{await pool.query('ALTER TABLE crew_assignment_operation ENABLE TRIGGER crew_assignment_identity_immutable');}
      await assert.rejects(()=>service.process(owner,f.operationId),status(409));assert.equal(calls,0);
    });
  } finally {await pool.end();}
});
