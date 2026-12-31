const assert=require('node:assert/strict'),{test}=require('node:test'),{randomUUID,randomBytes}=require('node:crypto');
const {Pool}=require('pg'),{UnauthorizedException,ConflictException,NotFoundException}=require('@nestjs/common');
const {CrewAssociationStore,newCrewOwnerToken}=require('../dist/crew-associations');
const {crewRevisionToken}=require('../dist/crew-revision-token');
const {Contracts}=require('../dist/contracts'),{applyMigrations,migrationPlan,checkSchema}=require('../dist/migrations');
const {applyCrewAssociationMigrations}=require('../dist/crew-migrations');
const {applyMigrations:marketMigrate}=require('../../marketplace/dist/migrations');
const {applyShiftSourceMigrations}=require('../../marketplace/dist/shift-migrations');
const {MarketplaceShiftSource}=require('../../marketplace/dist/shift-source');
const {JobPublication,ApplicationSubmission}=require('../../marketplace/dist/marketplace'),{Offers}=require('../../marketplace/dist/offers');
function work(){return{callerScope:'fixture:crew',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),requesterId:randomUUID(),workerId:randomUUID(),roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:'gzs1.'+randomBytes(32).toString('base64url')};}
test('gza1 is assignment, gzc1 is accepted Contract, never an Application/numeric revision',()=>{
 for(const kind of ['ASSIGNMENT','CONTRACT']){const values=new Set(Array.from({length:100},()=>newCrewOwnerToken(kind)));assert.equal(values.size,100);for(const value of values){assert.equal(value.length,48);assert.equal(crewRevisionToken(kind,value),value);}assert.throws(()=>crewRevisionToken(kind,'1'));}
 assert.throws(()=>newCrewOwnerToken('APPLICATION'));
});
test('unapproved caller/evidence ports deny before SQL; malformed commands cannot create records',async()=>{
 const store=new CrewAssociationStore({async connect(){assert.fail('unexpected SQL');},async query(){assert.fail('unexpected SQL');}}),w=work();
 await assert.rejects(()=>store.lookup('unregistered',w),e=>e.getStatus()===503);
 assert.throws(()=>store.record(null,{work:w,state:'CONFIRMED'},{}),e=>e.getStatus()===400);
 assert.throws(()=>store.lookup(null,{...w,extra:1}),e=>e.getStatus()===400);
});
test('native shift -> Job/Application/accepted Offer -> immutable Contract association and evidence-backed outcomes',async t=>{
 const url=new URL(process.env.CONTRACT_TEST_DATABASE_URL);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/gigzlk_contract_transport_test');
 const suffix=randomBytes(6).toString('hex'),cs='crew_contract_'+suffix,ms='crew_market_'+suffix,role='crew_reader_'+suffix;
 const admin=new Pool({connectionString:url.href}),cu=new URL(url),mu=new URL(url);cu.searchParams.set('options','-c search_path='+cs);mu.searchParams.set('options','-c search_path='+ms);
 let contract,market,reader,writer,created=false,writerCreated=false;const epoch=randomUUID(),shiftEpoch=randomUUID(),publisher=randomUUID(),worker=randomUUID(),fenceId=randomUUID();
 let revoked=false,sourceDown=false,closeAfterCommit=false,loseCommit=false,permissions=['WRITE','READ_HISTORY','RECORD','REJECT'],grantPublisher=publisher,namespace='fixture:crew-service',sourceCalls=0;
 const receipts=new Map(),prepareGates=new Map();
 try{
  await admin.query('CREATE SCHEMA '+cs);await admin.query('CREATE SCHEMA '+ms);await applyMigrations({connectionString:cu.href});await marketMigrate({connectionString:mu.href});
  contract=new Pool({connectionString:cu.href,max:4,connectionTimeoutMillis:1000});market=new Pool({connectionString:mu.href,max:4,connectionTimeoutMillis:1000});
  const base=(await contract.query('SELECT name,checksum FROM contract_schema_migration ORDER BY name')).rows;
  const legacyOffer={id:randomUUID(),jobId:randomUUID(),applicationId:randomUUID(),publisherId:publisher,workerId:worker,jobRevision:1,applicationRevision:1,revision:2,
   state:'ACCEPTED',terms:'Legacy native fixture, no Crew mapping',grossMinor:'100',currency:'LKR',acceptedAt:new Date().toISOString()};
  const legacy=await new Contracts(contract,{async resolveAcceptedOffer(){return legacyOffer;}},{async requireOperation(){}}).recordAcceptedOffer('LEGACY_FIXTURE',legacyOffer.id);
  const legacyBefore=(await contract.query('SELECT * FROM accepted_contract WHERE id=$1',[legacy.contractId])).rows[0];
  await t.test('separately invoked additive migration is idempotent, disabled, outside normal plans',async()=>{
   assert.equal(migrationPlan().length,4);assert.equal((await contract.query("SELECT to_regclass('contract_crew_operation') n")).rows[0].n,null);
   await applyCrewAssociationMigrations({connectionString:cu.href});await applyCrewAssociationMigrations({connectionString:cu.href});await checkSchema(contract);
   assert.deepEqual((await contract.query('SELECT name,checksum FROM contract_schema_migration ORDER BY name')).rows,base);
   assert.deepEqual((await contract.query('SELECT * FROM accepted_contract WHERE id=$1',[legacy.contractId])).rows[0],legacyBefore);
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_revision_binding')).rows[0].n,0,'legacy rows are never auto-adopted/tokenized');
   assert.equal((await contract.query('SELECT enabled FROM contract_crew_control')).rows[0].enabled,false);
  });
  await applyShiftSourceMigrations({connectionString:mu.href});
  await market.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000 WHERE id=true');
  await market.query('UPDATE marketplace_shift_control SET enabled=true,owner_epoch=$1,retained_operation_limit=100',[shiftEpoch]);
  const principal=id=>({accountId:id,audience:'MARKETPLACE'}),jobs=new JobPublication(market),apps=new ApplicationSubmission(market),offers=new Offers(market);
  const shiftSource=new MarketplaceShiftSource(market,{async admit(){return{grantId:randomUUID(),grantVersion:1,issuer:'fixture:marketplace',subject:'fixture:marketplace',audience:'fixture:marketplace',callerScope:'fixture:shift',accountId:publisher,publisherAccountId:publisher,ownerEpoch:shiftEpoch,expiresAt:Date.now()+30000,permissions:['WRITE','READ_CURRENT','READ_HISTORY']};},requireCurrent(){if(revoked)throw Error('fixture fence revoked');}});
  async function chain(record=true){
   const job=await jobs.publish(principal(publisher),{requestId:randomUUID(),title:'Crew fixture',description:'Synthetic',budgetMinor:100});
   const shift=await shiftSource.issue(null,{operationId:randomUUID(),shiftId:randomUUID(),jobId:job.id,expectedNativeRevision:0,expectedJobRevision:1});
   const application=await apps.submit(principal(worker),{jobId:job.id,message:'Synthetic'});
   const offer=await offers.create(principal(publisher),{requestId:randomUUID(),applicationId:application.id,expectedJobRevision:1,expectedApplicationRevision:1,terms:'Synthetic accepted terms',grossMinor:'100',currency:'LKR',expiresAt:new Date(Date.now()+3600000).toISOString()});
   await offers.decide(principal(worker),offer.id,1,'ACCEPT');
   const accepted=await offers.acceptedOffer(offer.id);
   if(record)await new Contracts(contract,{resolveAcceptedOffer:()=>offers.acceptedOffer(offer.id)},{async requireOperation(){}}).recordAcceptedOffer('EXPLICIT_NATIVE_FIXTURE',offer.id);
   const w={...work(),requesterId:publisher,workerId:worker,shiftId:shift.shiftId,shiftRevision:shift.shiftRevision};
   return{work:w,shift,applicationId:application.id,applicationRevision:accepted.applicationRevision,offerId:offer.id,offerRevision:accepted.revision};
  }
  const command=await chain();
  const authority={async admit(proof){if(proof!=='registered')throw new UnauthorizedException({code:'SERVICE_AUTH_INVALID'});return{grantId:randomUUID(),grantVersion:1,issuer:namespace,subject:namespace,audience:'fixture:contract',callerScope:'fixture:crew',accountId:publisher,publisherAccountId:grantPublisher,ownerEpoch:epoch,expiresAt:Date.now()+30000,permissions};},
   async verifyDecision(proof){if(!receipts.has(proof))throw Error('No independently verified owner receipt');return structuredClone(receipts.get(proof));},
   requireCurrent(phase,e,owner){assert.equal(Object.isFrozen(e),true);assert.equal(Object.isFrozen(e.input.work),true);if(revoked)throw Error('fixture current authority revoked');
    if(owner?.state&&owner.state!=='CONFIRMED')assert.ok([...receipts.values()].some(r=>r.receiptId===owner.receiptId),'receipt must be in independent fixture registry');
    if(owner?.state==='CONFIRMED'||owner?.accepted)assert.equal(owner.fenceId,fenceId);
   }};
  const sources={async prepare(c,signal){sourceCalls++;const gate=prepareGates.get(c.work.operationId);if(gate){gate.started();await gate.wait;}if(sourceDown)throw Error('private provider error');let shift;
   try{shift=await shiftSource.read(null,c.shift,signal);}catch(error){
    // Explicit trusted owner-adapter status mapping; no cross-package Nest
    // instanceof assumption or raw/unclassified upstream error forwarding.
    if(error.getStatus?.()===409&&error.getResponse?.().code==='CONFLICT')throw new ConflictException({code:'CONFLICT'});
    if(error.getStatus?.()===404&&error.getResponse?.().code==='NOT_FOUND')throw new NotFoundException({code:'NOT_FOUND'});
    throw Error('Native owner validation unavailable');
   }
   const job=(await market.query('SELECT state FROM marketplace_job WHERE id=$1',[shift.jobId])).rows[0];if(job.state!=='OPEN')throw new ConflictException({code:'CONFLICT'});
   return{shift,offer:await offers.acceptedOffer(c.offerId),jobState:'OPEN',sourceOwner:'fixture:marketplace-owner',sourceRevision:'native-v1',policyRevision:'crew-v1',fenceId,fenceVersion:1};}};
  const wrapped={query:(...args)=>contract.query(...args),async connect(){const c=await contract.connect();return{async query(...args){const r=await c.query(...args);if(args[0]==='COMMIT'&&loseCommit){loseCommit=false;throw Error('injected ACK loss');}return r;},release(destroy){c.release(destroy);if(closeAfterCommit)revoked=true;}};}};
  const store=new CrewAssociationStore(wrapped,authority,sources);
  const receipt=(w,state)=>{const proof=randomUUID();receipts.set(proof,{receiptId:randomUUID(),work:w,state,ownerEpoch:epoch,publisherAccountId:publisher,sourceOwner:'fixture:marketplace-owner',sourceRevision:'receipt-v1',policyRevision:'crew-v1',fenceId:randomUUID(),fenceVersion:1,noLateConfirmation:state==='REJECTED'});return proof;};
  await t.test('disabled/unregistered writer denies, no implicit acceptance or token records',async()=>{
   await assert.rejects(()=>store.associate('registered',command),e=>e.getStatus()===503);await assert.rejects(()=>store.associate('unregistered',command),e=>e.getStatus()===503);
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_revision_binding')).rows[0].n,0);
   await contract.query('UPDATE contract_crew_control SET enabled=true,owner_epoch=$1,retained_limit=100,decision_limit=30',[epoch]);
  });
  let confirmed;
  await t.test('actual accepted native chain persists canonical gza1/gzc1 and exact repeat identity',async()=>{
   const [a,b]=await Promise.all([store.associate('registered',command),store.associate('registered',command)]);assert.deepEqual(a,b);confirmed=a;
   assert.equal(a.status,'CONFIRMED');assert.equal(crewRevisionToken('ASSIGNMENT',a.confirmation.assignmentRevision),a.confirmation.assignmentRevision);assert.equal(crewRevisionToken('CONTRACT',a.confirmation.acceptedContractRevision),a.confirmation.acceptedContractRevision);
   const native=(await contract.query('SELECT id,assignment_id FROM accepted_contract WHERE source_offer_id=$1',[command.offerId])).rows[0];assert.equal(a.confirmation.assignmentId,native.assignment_id);assert.equal(a.confirmation.contractId,native.id);
   const live=(await market.query('SELECT revision FROM marketplace_application WHERE id=$1',[command.applicationId])).rows[0];assert.notEqual(live.revision,command.applicationRevision,'captured accepted revision is not overwritten by live Application revision');
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_revision_binding')).rows[0].n,1);
  });
  await t.test('current eligibility is separate from explicit historical disclosure; no source refresh on recovery',async()=>{
   await jobs.close(principal(publisher),command.shift.jobId,1);
   const calls=sourceCalls;sourceDown=true;assert.deepEqual(await store.lookup('registered',command.work),confirmed);assert.deepEqual(await store.associate('registered',command),confirmed);assert.equal(sourceCalls,calls);
   permissions=['WRITE'];await assert.rejects(()=>store.associate('registered',command),e=>e.getStatus()===403);permissions=['READ_HISTORY'];await assert.rejects(()=>store.associate('registered',command),e=>e.getStatus()===403);
   permissions=['WRITE','READ_HISTORY','RECORD','REJECT'];sourceDown=false;
   await assert.rejects(()=>store.associate('registered',{...command,work:{...command.work,operationId:randomUUID()}}),e=>e.getStatus()===409);
  });
  await t.test('foreign namespace/party/missing scopes conceal 404; changed/stale lineage conflicts 409',async()=>{
   namespace='fixture:foreign-service';await assert.rejects(()=>store.lookup('registered',command.work),e=>e.getStatus()===404);namespace='fixture:crew-service';
   grantPublisher=randomUUID();await assert.rejects(()=>store.lookup('registered',command.work),e=>e.getStatus()===404);grantPublisher=publisher;
   await assert.rejects(()=>store.lookup('registered',work()),e=>e.getStatus()===404);
   await assert.rejects(()=>store.associate('registered',{...command,applicationRevision:2}),e=>e.getStatus()===409);
   const fresh=await chain();await assert.rejects(()=>store.associate('registered',{...fresh,shift:{...fresh.shift,jobRevision:2}}),e=>e.getStatus()===409);
   const absent=await chain(false);await assert.rejects(()=>store.associate('registered',absent),e=>e.getStatus()===404);assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_owner_association')).rows[0].n,1);
  });
  await t.test('PENDING/UNKNOWN require verified original owner evidence; absence/errors never create rejection',async()=>{
   const w=work();await assert.rejects(()=>store.record('registered',{work:w,state:'PENDING'},{receiptId:randomUUID()}),e=>e.getStatus()===503);
   await assert.rejects(()=>store.record('registered',{work:w,state:'UNKNOWN'},receipt(w,'UNKNOWN')),e=>e.getStatus()===404);
   const proof=receipt(w,'PENDING');assert.equal((await store.record('registered',{work:w,state:'PENDING'},proof)).status,'PENDING');
   assert.equal((await store.record('registered',{work:w,state:'PENDING'},proof)).status,'PENDING');
   assert.equal((await store.record('registered',{work:w,state:'UNKNOWN'},receipt(w,'UNKNOWN'))).status,'UNKNOWN');
   assert.equal((await store.record('registered',{work:w,state:'PENDING'},proof)).status,'UNKNOWN','old receipt retry returns current historical outcome, never regresses the journal');
   await assert.rejects(()=>store.lookup('unregistered',w),e=>e.getStatus()===503);
   const before=(await contract.query('SELECT count(*)::int n FROM contract_crew_decision')).rows[0].n;
   const invalid=receipt(w,'REJECTED');receipts.get(invalid).noLateConfirmation=false;await assert.rejects(()=>store.record('registered',{work:w,state:'REJECTED'},invalid),e=>e.getStatus()===503);
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_decision')).rows[0].n,before);
  });
  await t.test('terminal rejection fences a delayed association and cannot flip a confirmed outcome',async()=>{
   const c=await chain(),proof=receipt(c.work,'REJECTED');assert.equal((await store.record('registered',{work:c.work,state:'REJECTED'},proof)).status,'REJECTED');
   await assert.rejects(()=>store.associate('registered',c),e=>e.getStatus()===409);assert.equal((await store.lookup('registered',c.work)).status,'REJECTED');
   await assert.rejects(()=>store.record('registered',{work:command.work,state:'REJECTED'},receipt(command.work,'REJECTED')),e=>e.getStatus()===409);
   assert.deepEqual(await store.lookup('registered',command.work),confirmed);
  });
  await t.test('rejection committed while owner preflight is held prevents late confirmation',async()=>{
   const c=await chain();let started,release;const seen=new Promise(r=>{started=r;}),wait=new Promise(r=>{release=r;});prepareGates.set(c.work.operationId,{started,wait});
   const pending=store.associate('registered',c);void pending.catch(()=>{});await seen;
   try{await store.record('registered',{work:c.work,state:'REJECTED'},receipt(c.work,'REJECTED'));}
   finally{release();prepareGates.delete(c.work.operationId);}
   await assert.rejects(()=>pending,e=>e.getStatus()===409);assert.equal((await store.lookup('registered',c.work)).status,'REJECTED');
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_owner_association WHERE operation_id=$1',[c.work.operationId])).rows[0].n,0);
  });
  await t.test('source mismatch/unavailability and post-lock revocation leave no partial owner association',async()=>{
   const c=await chain();sourceDown=true;await assert.rejects(()=>store.associate('registered',c),e=>e.getStatus()===503);sourceDown=false;
   const blocker=await contract.connect();let pending;
   try{await blocker.query('BEGIN');await blocker.query('SELECT id FROM contract_crew_control WHERE id=true FOR UPDATE');const pid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    pending=store.associate('registered',c);void pending.catch(()=>{});let waited=false;
    for(let i=0;i<30;i++){if((await contract.query('SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',[pid])).rowCount){waited=true;break;}await new Promise(r=>setTimeout(r,3));}
    assert.equal(waited,true);revoked=true;await blocker.query('COMMIT');await assert.rejects(()=>pending,e=>e.getStatus()===503);
   }finally{await blocker.query('ROLLBACK');blocker.release();if(pending)await pending.catch(()=>{});revoked=false;}
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_operation WHERE operation_id=$1',[c.work.operationId])).rows[0].n,0);
  });
  await t.test('lost commit ACK and post-cleanup withdrawal preserve original confirmation tokens',async()=>{
   for(const mode of ['lost','cleanup']){const c=await chain();loseCommit=mode==='lost';closeAfterCommit=mode==='cleanup';
    await assert.rejects(()=>store.associate('registered',c),e=>e.getStatus()===503);loseCommit=false;closeAfterCommit=false;revoked=false;
    const outcome=await store.lookup('registered',c.work);assert.equal(outcome.status,'CONFIRMED');assert.deepEqual(await store.associate('registered',c),outcome);
   }
  });
  await t.test('SQL snapshot/token/FK constraints and immutable decisions reject altered owner evidence',async()=>{
   for(const table of ['contract_crew_operation','contract_crew_decision','contract_crew_revision_binding','contract_crew_owner_association'])await assert.rejects(()=>contract.query('DELETE FROM '+table),e=>e.code==='P0001');
   const row=(await contract.query('SELECT * FROM contract_crew_revision_binding LIMIT 1')).rows[0];assert.equal(row.assignment_revision,1);assert.equal(row.accepted_contract_revision,1);assert.ok(row.accepted_snapshot);
   await assert.rejects(()=>contract.query('UPDATE contract_crew_decision SET state=\'REJECTED\''),e=>e.code==='P0001');
   const plan=await contract.query('SELECT prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1',[cs]);assert.ok(plan.rows.every(r=>r.prosecdef===false));
  });
  await t.test('database rejects forged snapshot/domain/command links and rejects terminal-state rewrites',async()=>{
   const c=await chain();await store.record('registered',{work:c.work,state:'PENDING'},receipt(c.work,'PENDING'));
   const native=(await contract.query('SELECT * FROM accepted_contract WHERE source_offer_id=$1',[c.offerId])).rows[0];
   const pair={contract_id:native.id,assignment_id:native.assignment_id,offer_id:c.offerId,publisher_id:publisher,worker_id:worker,assignment_revision:1,accepted_contract_revision:1,
    assignment_token:newCrewOwnerToken('ASSIGNMENT'),accepted_contract_token:newCrewOwnerToken('CONTRACT'),owner_epoch:epoch,accepted_snapshot:JSON.stringify(native.payload)};
   const insert=(table,row)=>{const k=Object.keys(row);return contract.query('INSERT INTO '+table+'('+k.join(',')+') VALUES('+k.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row));};
   for(const changed of [{assignment_token:c.shift.shiftRevision},{assignment_id:randomUUID()},{accepted_snapshot:JSON.stringify({...native.payload,applicationId:randomUUID()})}])await assert.rejects(()=>insert('contract_crew_revision_binding',{...pair,...changed}),e=>['23514','23503'].includes(e.code));
   await insert('contract_crew_revision_binding',pair);
   const row={caller_issuer:namespace,caller_subject:namespace,caller_audience:'fixture:contract',caller_scope:c.work.callerScope,operation_id:c.work.operationId,
    request_id:c.work.requestId,invitation_id:c.work.invitationId,requester_id:c.work.requesterId,role_id:c.work.roleId,shift_id:c.shift.shiftId,native_shift_revision:c.shift.nativeRevision,
    shift_revision_token:c.shift.shiftRevision,shift_owner_epoch:c.shift.ownerEpoch,job_id:c.shift.jobId,job_revision:c.shift.jobRevision,application_id:c.applicationId,application_revision:c.applicationRevision,
    offer_id:c.offerId,offer_revision:c.offerRevision,contract_id:native.id,assignment_id:native.assignment_id,publisher_id:publisher,worker_id:worker,assignment_revision:1,accepted_contract_revision:1,
    assignment_token:pair.assignment_token,accepted_contract_token:pair.accepted_contract_token,contract_owner_epoch:epoch,command:JSON.stringify({...c,applicationId:randomUUID()}),writer_grant_id:randomUUID(),writer_grant_version:1};
   await assert.rejects(()=>insert('contract_crew_owner_association',row),e=>e.code==='23514');
   const bad=receipts.get(receipt(command.work,'REJECTED'));
   await assert.rejects(()=>insert('contract_crew_decision',{caller_issuer:namespace,caller_subject:namespace,caller_audience:'fixture:contract',caller_scope:command.work.callerScope,operation_id:command.work.operationId,
    revision:2,state:'REJECTED',receipt_id:bad.receiptId,receipt:JSON.stringify(bad),no_late_confirmation:true,grant_id:randomUUID(),grant_version:1}),e=>e.code==='23514');
  });
  await t.test('separate restricted writer LOGIN inserts only owner evidence and cannot create native Contracts',async()=>{
   const wr=role+'_writer',password=randomBytes(24).toString('hex');await admin.query("CREATE ROLE "+wr+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");writerCreated=true;
   await contract.query('GRANT USAGE ON SCHEMA '+cs+' TO '+wr);
   for(const table of ['contract_crew_control','contract_crew_operation','contract_crew_decision','contract_crew_owner_association','contract_crew_revision_binding','accepted_contract'])await contract.query('GRANT SELECT ON '+table+' TO '+wr);
   for(const table of ['contract_crew_operation','contract_crew_decision','contract_crew_owner_association','contract_crew_revision_binding'])await contract.query('GRANT INSERT ON '+table+' TO '+wr);
   await contract.query('GRANT UPDATE(retained_operations) ON contract_crew_control TO '+wr);
   const wu=new URL(cu);wu.username=wr;wu.password=password;writer=new Pool({connectionString:wu.href,connectionTimeoutMillis:1000});
   const c=await chain();assert.equal((await new CrewAssociationStore(writer,authority,sources).associate('registered',c)).status,'CONFIRMED');
   for(const sql of ['INSERT INTO accepted_contract(id) VALUES(gen_random_uuid())','UPDATE contract_crew_control SET enabled=true','DELETE FROM contract_crew_decision','CREATE TABLE denied(id int)'])await assert.rejects(()=>writer.query(sql),e=>e.code==='42501');
  });
  await t.test('real SELECT-only historical LOGIN succeeds but cannot write or bypass capacity/restore denial',async()=>{
   const password=randomBytes(24).toString('hex');await admin.query("CREATE ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");created=true;
   await contract.query('GRANT USAGE ON SCHEMA '+cs+' TO '+role);for(const table of ['contract_crew_control','contract_crew_operation','contract_crew_decision','contract_crew_owner_association'])await contract.query('GRANT SELECT ON '+table+' TO '+role);
   const ru=new URL(cu);ru.username=role;ru.password=password;reader=new Pool({connectionString:ru.href,connectionTimeoutMillis:1000});permissions=['READ_HISTORY'];
   assert.deepEqual(await new CrewAssociationStore(reader,authority).lookup('registered',command.work),confirmed);
   for(const sql of ['SELECT accepted_snapshot FROM contract_crew_revision_binding','SELECT payload FROM accepted_contract','SELECT * FROM '+ms+'.marketplace_job','INSERT INTO contract_crew_operation(operation_id) VALUES(gen_random_uuid())','UPDATE contract_crew_control SET enabled=true','CREATE TABLE denied(id int)'])await assert.rejects(()=>reader.query(sql),e=>e.code==='42501');
   permissions=['WRITE','READ_HISTORY','RECORD','REJECT'];await contract.query('UPDATE contract_crew_control SET retained_limit=retained_operations');
   const c=await chain();await assert.rejects(()=>store.associate('registered',c),e=>e.getStatus()===503);assert.deepEqual(await store.lookup('registered',command.work),confirmed);
   await contract.query('UPDATE contract_crew_control SET owner_epoch=$1',[randomUUID()]);await assert.rejects(()=>store.lookup('registered',command.work),e=>e.getStatus()===503);
  });
  await t.test('tampered separate migration ledger fails without altering normal migration history',async()=>{
   await contract.query("UPDATE contract_crew_schema_migration SET checksum=repeat('0',64)");await assert.rejects(()=>applyCrewAssociationMigrations({connectionString:cu.href}));
   assert.deepEqual((await contract.query('SELECT name,checksum FROM contract_schema_migration ORDER BY name')).rows,base);
  });
 }finally{await reader?.end();await writer?.end();await contract?.end();await market?.end();await admin.query('DROP SCHEMA IF EXISTS '+cs+' CASCADE');await admin.query('DROP SCHEMA IF EXISTS '+ms+' CASCADE');for(const r of [...(created?[role]:[]),...(writerCreated?[role+'_writer']:[])]){await admin.query('DROP OWNED BY '+r);await admin.query('DROP ROLE '+r);}await admin.end();}
});
