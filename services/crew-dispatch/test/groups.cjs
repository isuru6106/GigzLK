// Synthetic crew identities and staffing references. No external grants or assignments.
require('reflect-metadata');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {CrewGroups}=require('../dist/groups');
const {CrewStaffing}=require('../dist/staffing');
const {CrewModule}=require('../dist/crew.module');

test('consent-based crews and versioned staffing snapshots',async t=>{
  const url=new URL(process.env.CREW_TEST_DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_crew_test');
  const schema='crew_consent_'+randomUUID().replaceAll('-','');
  const bootstrap=new Pool({connectionString:url.toString()});
  await bootstrap.query('CREATE SCHEMA '+schema);await bootstrap.end();
  const pool=new Pool({connectionString:url.toString(),options:'-c search_path='+schema});
  try{
    for(const file of ['001_staffing.sql','002_crews.sql','003_assignment_coordination.sql'])await pool.query(readFileSync(join(__dirname,'../migrations',file),'utf8'));
    const owner=randomUUID(),worker=randomUUID(),other=randomUUID(),crewId=randomUUID();
    let denied=null;
    const authority={async resolve(accountId){return {callerScope:'synthetic-service',accountId};},
      async require(_proof,action){if(action===denied){const{ForbiddenException}=require('@nestjs/common');throw new ForbiddenException();}}};
    const groups=new CrewGroups(pool,authority),staffing=new CrewStaffing(pool,authority);
    const create={action:'CREATE_CREW',crewId,name:'Synthetic crew'};
    const createOp=randomUUID();
    await t.test('normal module denies, exact retries create one crew without implicit membership',async()=>{
      const provider=CrewModule.withPool(pool).providers.find(p=>p.provide===CrewGroups);
      await assert.rejects(()=>provider.useFactory().mutate(owner,randomUUID(),create),e=>e.getStatus()===503);
      const result=await Promise.all([groups.mutate(owner,createOp,create),groups.mutate(owner,createOp,create)]);
      assert.deepEqual(result[0],result[1]);assert.equal((await groups.members(owner,crewId)).members.length,0);
      await assert.rejects(()=>groups.mutate(owner,createOp,{...create,name:'Changed'}),e=>e.getStatus()===409);
    });
    await t.test('only leader invites; only the invited worker can consent for themselves',async()=>{
      await assert.rejects(()=>groups.mutate(other,randomUUID(),{action:'INVITE_MEMBER',crewId,expectedRevision:1,workerId:worker}),e=>e.getStatus()===403);
      await groups.mutate(owner,randomUUID(),{action:'INVITE_MEMBER',crewId,expectedRevision:1,workerId:worker});
      await assert.rejects(()=>groups.mutate(owner,randomUUID(),{action:'JOIN_CREW',crewId,workerId:worker}),e=>e.getStatus()===400);
      await assert.rejects(()=>groups.mutate(owner,randomUUID(),{action:'JOIN_CREW',crewId}),e=>e.getStatus()===409);
      const op=randomUUID();
      const result=await Promise.all([groups.mutate(worker,op,{action:'JOIN_CREW',crewId}),groups.mutate(worker,op,{action:'JOIN_CREW',crewId})]);
      assert.deepEqual(result[0],result[1]);assert.equal(result[0].membership,'JOINED');assert.equal(result[0].acceptsWork,false);
    });
    let batch,requestId,roleId;
    await t.test('crew revision snapshots include joined members and preserve individual work consent',async()=>{
      requestId=randomUUID();roleId=randomUUID();
      await staffing.mutate(owner,randomUUID(),{action:'CREATE',requestId,shiftId:randomUUID(),shiftRevision:'synthetic-shift-1',roles:[{id:roleId,name:'Synthetic role',quantity:1}]});
      const invite={action:'INVITE_CREW',requestId,expectedRevision:1,roleId,crewId,crewRevision:2,expiresAt:new Date(Date.now()+3600000).toISOString()};
      await assert.rejects(()=>staffing.mutate(owner,randomUUID(),invite),e=>e.getStatus()===409);
      batch=await staffing.mutate(owner,randomUUID(),{...invite,crewRevision:3});
      assert.deepEqual(batch.invitations.map(i=>i.workerId),[worker]);
      const snapshot=(await pool.query('SELECT recipient_snapshot FROM crew_invitation WHERE batch_id=$1',[batch.batchId])).rows[0].recipient_snapshot;
      assert.deepEqual(snapshot,{workerId:worker,source:'CONSENTED_CREW',crewId,crewRevision:3});
      assert.equal((await staffing.summary(owner,requestId)).roles[0].reserved,0);
      await assert.rejects(()=>staffing.mutate(owner,randomUUID(),{action:'ACCEPT',requestId,invitationId:batch.invitations[0].invitationId}),e=>e.getStatus()===403);
    });
    await t.test('leave excludes future snapshots and does not alter historical staffing invitations',async()=>{
      await groups.mutate(worker,randomUUID(),{action:'LEAVE_CREW',crewId});
      const before=(await pool.query('SELECT recipient_snapshot,state FROM crew_invitation WHERE batch_id=$1',[batch.batchId])).rows[0];
      assert.equal(before.state,'INVITED');assert.equal(before.recipient_snapshot.crewRevision,3);
      await assert.rejects(()=>staffing.mutate(owner,randomUUID(),{action:'INVITE_CREW',requestId,expectedRevision:2,roleId,crewId,crewRevision:4,expiresAt:new Date(Date.now()+3600000).toISOString()}),e=>e.getStatus()===409);
      const accepted=await staffing.mutate(worker,randomUUID(),{action:'ACCEPT',requestId,invitationId:batch.invitations[0].invitationId});
      assert.equal(accepted.state,'ACCEPTED_PENDING_ASSIGNMENT');
    });
    await t.test('reinvitation requires fresh consent, and denial rolls back member changes',async()=>{
      denied='DISCLOSE_CREW';
      await assert.rejects(()=>groups.mutate(owner,randomUUID(),{action:'INVITE_MEMBER',crewId,expectedRevision:4,workerId:worker}),e=>e.getStatus()===403);
      denied=null;assert.equal((await groups.members(owner,crewId)).revision,4);
      await groups.mutate(owner,randomUUID(),{action:'INVITE_MEMBER',crewId,expectedRevision:4,workerId:worker});
      await groups.mutate(worker,randomUUID(),{action:'DECLINE_CREW',crewId});
      assert.equal((await groups.members(owner,crewId)).members[0].state,'DECLINED');
      await groups.mutate(owner,randomUUID(),{action:'INVITE_MEMBER',crewId,expectedRevision:6,workerId:worker});
    });
    await t.test('join/removal race has one valid transition under the crew row lock',async()=>{
      const results=await Promise.allSettled([
        groups.mutate(worker,randomUUID(),{action:'JOIN_CREW',crewId}),
        groups.mutate(owner,randomUUID(),{action:'REMOVE_MEMBER',crewId,expectedRevision:7,workerId:worker}),
      ]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(results.find(r=>r.status==='rejected').reason.getStatus(),409);
      assert.equal((await groups.members(owner,crewId)).revision,8);
    });
    await t.test('archival blocks new mutations while original result replay remains authorized',async()=>{
      const before=await groups.members(owner,crewId);
      await groups.mutate(owner,randomUUID(),{action:'ARCHIVE_CREW',crewId,expectedRevision:before.revision});
      await assert.rejects(()=>groups.mutate(owner,randomUUID(),{action:'INVITE_MEMBER',crewId,expectedRevision:9,workerId:other}),e=>e.getStatus()===409);
      assert.equal((await groups.mutate(owner,createOp,create)).state,'ACTIVE');
      denied='DISCLOSE_CREW';await assert.rejects(()=>groups.mutate(owner,createOp,create),e=>e.getStatus()===403);denied=null;
      await assert.rejects(()=>groups.members(other,crewId),e=>e.getStatus()===403);
    });
    await t.test('lost commit recovery preserves crew identity and one audit entry',async()=>{
      const operationId=randomUUID(),id=randomUUID(),command={action:'CREATE_CREW',crewId:id,name:'Synthetic uncertain crew'};
      const uncertain={async connect(){const client=await pool.connect();return {release:()=>client.release(),async query(sql,values){
        const result=await client.query(sql,values);if(sql==='COMMIT')throw new Error('Synthetic lost acknowledgement');return result;
      }};}};
      await assert.rejects(()=>new CrewGroups(uncertain,authority).mutate(owner,operationId,command),e=>e.getStatus()===503);
      assert.equal((await groups.mutate(owner,operationId,command)).crewId,id);
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM crew_group_audit WHERE operation_id=$1',[operationId])).rows[0].n,1);
    });
  }finally{await pool.end();}
});
