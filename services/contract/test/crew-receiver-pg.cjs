const assert=require('node:assert/strict'),{test}=require('node:test');
const {Pool}=require('pg'),{randomUUID,randomBytes,generateKeyPairSync,sign}=require('node:crypto');
const {HttpException}=require('@nestjs/common');
const {applyMigrations}=require('../dist/migrations'),{applyCrewAssociationMigrations}=require('../dist/crew-migrations');
const {CrewAssociationStore}=require('../dist/crew-associations');
const {CrewReceiver,CREW_RECEIVER_IDENTITY:issuer,CREW_CONTRACT_AUDIENCE:audience}=require('../dist/crew-receiver');
const {verifyCrewQueryPrivileges,verifyCrewReceiverProvisioning,CREW_LOOKUP_COLUMNS}=require('../dist/crew-provisioning');

test('Crew unmounted receiver with separate restricted lookup/replay LOGINs and native owner journal',async t=>{
 const url=new URL(process.env.CONTRACT_TEST_DATABASE_URL);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/gigzlk_contract_transport_test');
 const suffix=randomBytes(5).toString('hex'),schema='crew_receiver_'+suffix,readRole='crew_lookup_'+suffix,replayRole='crew_replay_'+suffix;
 const password=randomBytes(24).toString('hex'),epoch=randomUUID(),publisher=randomUUID(),worker=randomUUID(),created=[];
 const admin=new Pool({connectionString:url.href}),scoped=new URL(url);scoped.searchParams.set('options','-c search_path='+schema);
 let owner,reader,replay,registered=true,restore=true,history=true,foreign=false,settled=0;
 const keys={old:generateKeyPairSync('rsa',{modulusLength:2048}),next:generateKeyPairSync('rsa',{modulusLength:2048})},active=new Set(['old','next']);
 const work={callerScope:'fixture:crew-receiver',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),requesterId:randomUUID(),workerId:worker,roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:'gzs1.'+randomBytes(32).toString('base64url')};
 const token=(kid='old',changes={})=>{const now=Math.floor(Date.now()/1000),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),s=enc({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid})+'.'+enc({iss:issuer,sub:issuer,aud:audience,iat:now,exp:now+30,jti:randomBytes(16).toString('hex'),...changes});return s+'.'+sign('sha256',Buffer.from(s),keys[kid].privateKey).toString('base64url');};
 const request=(assertion=token(),post=false,w=work)=>({method:post?'POST':'GET',url:'/internal/v1/contracts/crew/operations/'+w.operationId+(post?'/resolve':''),rawHeaders:['Authorization','Bearer '+assertion,...(post?['Content-Type','application/json','Idempotency-Key',w.operationId]:[])],...(post?{body:Buffer.from(JSON.stringify(w))}:{})});
 const external=()=>{if(!restore||!registered)throw Error('independent fixture authority denied');};
 try{
  await admin.query('CREATE SCHEMA '+schema);await applyMigrations({connectionString:scoped.href});await applyCrewAssociationMigrations({connectionString:scoped.href});
  owner=new Pool({connectionString:scoped.href,max:2});await owner.query('UPDATE contract_crew_control SET enabled=true,owner_epoch=$1,retained_limit=10,decision_limit=10',[epoch]);
  // Seed owner-written pending evidence through the real writer, not receiver SQL.
  const nativeAuthority={async admit(){return{grantId:randomUUID(),grantVersion:1,issuer,subject:issuer,audience,callerScope:work.callerScope,accountId:work.requesterId,publisherAccountId:publisher,ownerEpoch:epoch,expiresAt:Date.now()+30000,permissions:['RECORD','READ_HISTORY']};},async verifyDecision(){return{receiptId:randomUUID(),work,state:'PENDING',ownerEpoch:epoch,publisherAccountId:publisher,sourceOwner:'owner-fixture',sourceRevision:'1',policyRevision:'1',fenceId:randomUUID(),fenceVersion:1,noLateConfirmation:false};},requireCurrent(){external();}};
  await new CrewAssociationStore(owner,nativeAuthority).record('synthetic-owner-proof',{work,state:'PENDING'},'synthetic-receipt-proof');
  for(const role of [readRole,replayRole]){await admin.query('CREATE ROLE '+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");created.push(role);await admin.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);}
  const db=url.pathname.slice(1);await admin.query('REVOKE TEMPORARY ON DATABASE '+db+' FROM PUBLIC');
  await owner.query('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA '+schema+' FROM PUBLIC');
  await owner.query('ALTER DEFAULT PRIVILEGES IN SCHEMA '+schema+' REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
  for(const [table,columns] of Object.entries(CREW_LOOKUP_COLUMNS))await owner.query('GRANT SELECT('+columns.join(',')+') ON '+table+' TO '+readRole);
  await owner.query('GRANT INSERT(issuer,jti,expires_at) ON contract_service_assertion_replay TO '+replayRole);
  const roleUrl=role=>{const u=new URL(scoped);u.username=role;u.password=password;return u.href;};
  reader=new Pool({connectionString:roleUrl(readRole),max:1,connectionTimeoutMillis:150});replay=new Pool({connectionString:roleUrl(replayRole),max:1,connectionTimeoutMillis:150});
  const store=new CrewAssociationStore(reader,{async admit(e,action,input){external();if(action!=='LOOKUP'||!history)throw new HttpException({code:'FORBIDDEN'},403);
    if(e.identity.issuer!==issuer||e.identity.subject!==issuer||e.identity.audience!==audience||e.work.operationId!==input.work.operationId)throw Error('invalid fixture delegation');
    return{grantId:e.grantId,grantVersion:e.grantVersion,issuer,subject:issuer,audience,callerScope:work.callerScope,accountId:worker,publisherAccountId:foreign?randomUUID():publisher,ownerEpoch:epoch,expiresAt:e.expiresAtMs,permissions:['READ_HISTORY']};},async verifyDecision(){assert.fail('receiver cannot record');},requireCurrent(){external();if(!history)throw new HttpException({code:'FORBIDDEN'},403);}});
  const registration={identity:{issuer,subject:issuer,audience,keys:new Map(Object.entries(keys).map(([id,k])=>[id,k.publicKey]))},version:1,actions:['RESOLVE_CREW_OWNER_ASSOCIATION','LOOKUP_CREW_OWNER_ASSOCIATION']};
  const authority={async resolve(identity,target){external();if(!history)throw new HttpException({code:'FORBIDDEN'},403);return{identity,target,registrationVersion:1,grantId:randomUUID(),grantVersion:1,grantIssuer:'independent-fixture',expiresAtMs:Date.now()+20000,work:{...work,operationId:target.operationId}};},requireCurrent(_phase,e){external();if(!active.has(e.identity.keyId))throw Error('retired current registration');}};
  const provisioning={async reserve(){await verifyCrewReceiverProvisioning(reader,replay,epoch,external);return{check:external,async settle(){settled++;}};}};
  const receiver=new CrewReceiver(replay,registration,authority,provisioning,store);
  await t.test('column-level query privilege reports succeed under independently authenticated restricted LOGINs',async()=>{
   for(const [pool,purpose] of [[reader,'LOOKUP'],[replay,'REPLAY']]){const report=await verifyCrewQueryPrivileges(pool,purpose,epoch,external);assert.equal(report.kind,'LOCAL_QUERY_EVIDENCE_ONLY');assert.ok(report.durationMs<800);t.diagnostic(JSON.stringify({measurement:'restricted-query-audit',purpose,durationMs:report.durationMs}));}
   for(const sql of ['SELECT payload FROM accepted_contract','UPDATE contract_crew_control SET enabled=false','INSERT INTO contract_crew_operation DEFAULT VALUES','DELETE FROM contract_crew_decision','CREATE TABLE denied(id int)'])await assert.rejects(()=>reader.query(sql),e=>e.code==='42501');
   await assert.rejects(()=>replay.query('SELECT * FROM contract_service_assertion_replay'),e=>e.code==='42501');
   await assert.rejects(()=>reader.query('SET ROLE '+replayRole),e=>e.code==='42501');
  });
  await t.test('real replay INSERT admits once; receiver only reads original native outcome and never writes associations',async()=>{
   const before=(await owner.query('SELECT count(*) n FROM contract_crew_operation')).rows[0];
   for(const post of [false,true]){const start=performance.now(),response=await receiver.handle(request(token(),post));assert.equal(response.status,200);assert.deepEqual(response.body,{work,status:'PENDING'});t.diagnostic(JSON.stringify({measurement:'unmounted-native-receiver',method:post?'POST':'GET',durationMs:performance.now()-start}));}
   assert.deepEqual((await owner.query('SELECT count(*) n FROM contract_crew_operation')).rows[0],before);
   const assertion=token();assert.equal((await receiver.handle(request(assertion))).status,200);assert.equal((await receiver.handle(request(assertion))).status,503);
   assert.equal((await owner.query('SELECT count(*)::int n FROM contract_crew_owner_association')).rows[0].n,0);
  });
  await t.test('unregistered, independent audience and permission failures deny without user-session misclassification',async()=>{
   registered=false;assert.equal((await receiver.handle(request())).status,503);registered=true;
   assert.equal((await receiver.handle(request(token('old',{aud:'urn:gigzlk:local:auth'})))).status,503);
   history=false;assert.equal((await receiver.handle(request())).status,403);history=true;
   const lookupOnly=new CrewReceiver(replay,{...registration,actions:['LOOKUP_CREW_OWNER_ASSOCIATION']},authority,provisioning,store);assert.equal((await lookupOnly.handle(request(token(),true))).status,403);
  });
  await t.test('missing and foreign publisher histories conceal 404; absent evidence never becomes REJECTED',async()=>{
   const missing=await receiver.handle(request(token(),false,{...work,operationId:randomUUID()}));assert.equal(missing.status,404);assert.deepEqual(missing.body,{code:'NOT_FOUND'});
   foreign=true;assert.equal((await receiver.handle(request())).status,404);foreign=false;
  });
  await t.test('overlapping registered keys work, retirement denies old snapshots and new registration excludes retired kid',async()=>{
   assert.equal((await receiver.handle(request(token('next')))).status,200);active.delete('old');assert.equal((await receiver.handle(request())).status,503);
   const rotated=new CrewReceiver(replay,{...registration,identity:{...registration.identity,keys:new Map([['next',keys.next.publicKey]])}},authority,provisioning,store);
   assert.equal((await rotated.handle(request())).status,503);assert.equal((await rotated.handle(request(token('next')))).status,200);active.add('old');
  });
  await t.test('trigger replica-only, unsafe column/grant, stale epoch and revoked independent restore fail readiness',async()=>{
   await owner.query('ALTER TABLE contract_crew_decision ENABLE REPLICA TRIGGER contract_crew_decision_guard');await assert.rejects(()=>verifyCrewQueryPrivileges(reader,'LOOKUP',epoch,external));await owner.query('ALTER TABLE contract_crew_decision ENABLE TRIGGER contract_crew_decision_guard');
   await owner.query('GRANT SELECT ON contract_crew_revision_binding TO '+readRole);await assert.rejects(()=>verifyCrewQueryPrivileges(reader,'LOOKUP',epoch,external));await owner.query('REVOKE SELECT ON contract_crew_revision_binding FROM '+readRole);
   await owner.query('GRANT SELECT(work) ON contract_crew_operation TO '+readRole+' WITH GRANT OPTION');await assert.rejects(()=>verifyCrewQueryPrivileges(reader,'LOOKUP',epoch,external));await owner.query('REVOKE GRANT OPTION FOR SELECT(work) ON contract_crew_operation FROM '+readRole);
   await assert.rejects(()=>verifyCrewQueryPrivileges(reader,'LOOKUP',randomUUID(),external));restore=false;assert.equal((await receiver.handle(request())).status,503);restore=true;
  });
  await t.test('current authority revoked during a real SQL table-lock wait withholds all facts after wait',async()=>{
   const blocker=await owner.connect();await blocker.query('BEGIN');await blocker.query('LOCK TABLE contract_crew_operation IN ACCESS EXCLUSIVE MODE');
   // Provisioning completed first; stop immediately before invoking the real store.
   let entered;const atRead=new Promise(r=>{entered=r;});const wrapped={async lookup(...args){entered();return store.lookup(...args);}};
   const held=new CrewReceiver(replay,registration,authority,provisioning,wrapped);const response=held.handle(request());await atRead;
   await new Promise(r=>setTimeout(r,25));history=false;await blocker.query('ROLLBACK');blocker.release();assert.equal((await response).status,403);history=true;
  });
  assert.ok(settled>0);
 }finally{
  await Promise.all([reader?.end(),replay?.end(),owner?.end()]);
  await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
  for(const role of created)await admin.query('DROP ROLE '+role);
  await admin.end();
 }
});
