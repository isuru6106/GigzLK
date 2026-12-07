// Synthetic requester/workers and shift references; no authoritative schedule.
require('reflect-metadata');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {CrewStaffing}=require('../dist/staffing');
const {CrewModule}=require('../dist/crew.module');

test('invalid input precedes authority; storage failures remain unavailable',async()=>{
  const command={action:'CREATE',requestId:randomUUID(),shiftId:randomUUID(),shiftRevision:'synthetic-1',
    roles:[{id:randomUUID(),name:'Synthetic',quantity:1}]};
  const authority={async resolve(){return {callerScope:'synthetic',accountId:randomUUID()};},async require(){}};
  const service=new CrewStaffing({async connect(){throw new Error('private storage diagnostics');}},authority);
  await assert.rejects(()=>service.mutate(null,randomUUID(),{...command,roles:[null]}),e=>e.getStatus()===400);
  await assert.rejects(()=>service.mutate(null,randomUUID(),command),e=>e.getStatus()===503&&!JSON.stringify(e.getResponse()).includes('private'));
});

test('Crew staffing capacity and invitation recovery with PostgreSQL',async t=>{
  const url=new URL(process.env.CREW_TEST_DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_crew_test');
  const schema='crew_test_'+randomUUID().replaceAll('-','');
  const bootstrap=new Pool({connectionString:url.toString()});
  await bootstrap.query('CREATE SCHEMA '+schema);await bootstrap.end();
  const pool=new Pool({connectionString:url.toString(),options:'-c search_path='+schema});
  try {
    for(const file of ['001_staffing.sql','002_crews.sql','003_assignment_coordination.sql'])await pool.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
    const owner=randomUUID(),workers=[randomUUID(),randomUUID(),randomUUID()],requestId=randomUUID(),roleId=randomUUID();
    let denied=null;
    const authority={
      async resolve(proof){return {callerScope:'synthetic-service',accountId:proof};},
      async require(_proof,action){if(action===denied){const{ForbiddenException}=require('@nestjs/common');throw new ForbiddenException();}},
    };
    const service=new CrewStaffing(pool,authority);
    const create={action:'CREATE',requestId,shiftId:randomUUID(),shiftRevision:'synthetic-upstream-revision-7',
      roles:[{id:roleId,name:'Synthetic role',quantity:1},{id:randomUUID(),name:'Synthetic second role',quantity:2}]};
    const createOp=randomUUID();
    await t.test('normal Nest runtime denies and malformed capacities fail',async()=>{
      await assert.rejects(()=>CrewModule.withPool(pool).providers[0].useFactory().mutate(owner,randomUUID(),create),e=>e.getStatus()===503);
      await assert.rejects(()=>service.mutate(owner,randomUUID(),{...create,roles:[{id:roleId,name:'Synthetic',quantity:0}]}),e=>e.getStatus()===400);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM crew_staffing_request')).rows[0].n,0);
    });
    await t.test('concurrent create retries persist one request/audit with immutable binding',async()=>{
      const result=await Promise.all([service.mutate(owner,createOp,create),service.mutate(owner,createOp,create)]);
      assert.deepEqual(result[0],result[1]);
      await assert.rejects(()=>service.mutate(owner,createOp,{...create,shiftRevision:'changed'}),e=>e.getStatus()===409);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM crew_audit')).rows[0].n,1);
    });
    let batch;
    await t.test('batch snapshots reject duplicate recipients and unauthorized owners',async()=>{
      const invite={action:'INVITE',requestId,expectedRevision:1,roleId,workerIds:workers,expiresAt:new Date(Date.now()+3600000).toISOString()};
      await assert.rejects(()=>service.mutate(owner,randomUUID(),{...invite,workerIds:[workers[0],workers[0]]}),e=>e.getStatus()===400);
      await assert.rejects(()=>service.mutate(workers[0],randomUUID(),invite),e=>e.getStatus()===403);
      batch=await service.mutate(owner,randomUUID(),invite);
      assert.equal(batch.invitations.length,3);
      assert.equal((await pool.query('SELECT recipient_snapshot FROM crew_invitation LIMIT 1')).rows[0].recipient_snapshot.source,'EXPLICIT_OWNER_SELECTION');
      await assert.rejects(()=>service.mutate(owner,randomUUID(),{...invite,expectedRevision:2}),e=>e.getStatus()===409);
    });
    let winner;
    await t.test('acceptance race reserves only one slot and never confirms assignment',async()=>{
      const invitations=batch.invitations;
      const results=await Promise.allSettled(invitations.map(i=>service.mutate(i.workerId,randomUUID(),{action:'ACCEPT',requestId,invitationId:i.invitationId})));
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      const index=results.findIndex(r=>r.status==='fulfilled');winner=invitations[index];
      assert.equal(results[index].value.state,'ACCEPTED_PENDING_ASSIGNMENT');
      assert.equal(results[index].value.assignmentConfirmed,false);
      const summary=await service.summary(owner,requestId);
      assert.equal(summary.roles[0].reserved,1);assert.equal(summary.roles[0].unfilled,0);
      assert.equal(summary.roles[1].unfilled,2);assert.equal(summary.roles[0].assigned,0);
      await assert.rejects(()=>service.summary(workers[0],requestId),e=>e.getStatus()===403);
    });
    await t.test('leader cannot consent for a worker; accepted slots cannot expire or cancel',async()=>{
      const other=batch.invitations.find(i=>i.workerId!==winner.workerId);
      await assert.rejects(()=>service.mutate(owner,randomUUID(),{action:'ACCEPT',requestId,invitationId:other.invitationId}),e=>e.getStatus()===403);
      await assert.rejects(()=>service.mutate(owner,randomUUID(),{action:'CANCEL_REQUEST',requestId}),e=>e.getStatus()===409);
      await assert.rejects(()=>service.mutate(owner,randomUUID(),{action:'CANCEL_INVITATION',requestId,invitationId:winner.invitationId}),e=>e.getStatus()===409);
      await pool.query("UPDATE crew_invitation SET expires_at=clock_timestamp()-interval '1 second' WHERE request_id=$1",[requestId]);
      const expired=await service.mutate(owner,randomUUID(),{action:'EXPIRE',requestId});
      assert.equal(expired.expired,2);
      assert.equal((await service.summary(owner,requestId)).roles[0].reserved,1);
    });
    await t.test('decline/cancel/expiry transitions and denial roll back atomically',async()=>{
      const request=randomUUID(),role=randomUUID();
      await service.mutate(owner,randomUUID(),{...create,requestId:request,roles:[{id:role,name:'Synthetic role',quantity:3}]});
      const invited=await service.mutate(owner,randomUUID(),{action:'INVITE',requestId:request,expectedRevision:1,roleId:role,workerIds:workers,expiresAt:new Date(Date.now()+3600000).toISOString()});
      const [a,b,c]=invited.invitations;
      denied='DISCLOSE';
      await assert.rejects(()=>service.mutate(a.workerId,randomUUID(),{action:'ACCEPT',requestId:request,invitationId:a.invitationId}),e=>e.getStatus()===403);
      denied=null;
      assert.equal((await pool.query('SELECT state FROM crew_invitation WHERE id=$1',[a.invitationId])).rows[0].state,'INVITED');
      assert.equal((await service.mutate(a.workerId,randomUUID(),{action:'DECLINE',requestId:request,invitationId:a.invitationId})).state,'DECLINED');
      assert.equal((await service.mutate(owner,randomUUID(),{action:'CANCEL_INVITATION',requestId:request,invitationId:b.invitationId})).state,'CANCELLED');
      await pool.query("UPDATE crew_invitation SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[c.invitationId]);
      await assert.rejects(()=>service.mutate(c.workerId,randomUUID(),{action:'ACCEPT',requestId:request,invitationId:c.invitationId}),e=>e.getStatus()===409);
      assert.equal((await service.mutate(owner,randomUUID(),{action:'CANCEL_REQUEST',requestId:request})).state,'CANCELLED');
    });
    await t.test('request cancellation and worker acceptance serialize in either order',async()=>{
      const request=randomUUID(),role=randomUUID();
      await service.mutate(owner,randomUUID(),{...create,requestId:request,roles:[{id:role,name:'Synthetic race',quantity:1}]});
      const batch=await service.mutate(owner,randomUUID(),{action:'INVITE',requestId:request,expectedRevision:1,roleId:role,workerIds:[workers[0]],expiresAt:new Date(Date.now()+3600000).toISOString()});
      const results=await Promise.allSettled([
        service.mutate(owner,randomUUID(),{action:'CANCEL_REQUEST',requestId:request}),
        service.mutate(workers[0],randomUUID(),{action:'ACCEPT',requestId:request,invitationId:batch.invitations[0].invitationId}),
      ]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(results.find(r=>r.status==='rejected').reason.getStatus(),409);
      const state=(await pool.query('SELECT state FROM crew_staffing_request WHERE id=$1',[request])).rows[0].state;
      const invitation=(await pool.query('SELECT state FROM crew_invitation WHERE request_id=$1',[request])).rows[0].state;
      assert.ok(state==='CANCELLED'?invitation==='CANCELLED':invitation==='ACCEPTED_PENDING_ASSIGNMENT');
    });
    await t.test('lost commit acknowledgement recovers original identity without duplicate work',async()=>{
      const operationId=randomUUID(),request=randomUUID();
      const command={...create,requestId:request};
      const uncertain={async connect(){
        const client=await pool.connect();
        return {release:()=>client.release(),async query(sql,values){
          const result=await client.query(sql,values);
          if(sql==='COMMIT')throw new Error('Synthetic lost acknowledgement');
          return result;
        }};
      }};
      await assert.rejects(()=>new CrewStaffing(uncertain,authority).mutate(owner,operationId,command),e=>e.getStatus()===503);
      assert.equal((await service.mutate(owner,operationId,command)).requestId,request);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM crew_audit WHERE operation_id=$1',[operationId])).rows[0].n,1);
      denied='CREATE';assert.equal((await service.mutate(owner,operationId,command)).requestId,request);
      denied='DISCLOSE';await assert.rejects(()=>service.mutate(owner,operationId,command),e=>e.getStatus()===403);denied=null;
    });
  } finally {await pool.end();}
});
