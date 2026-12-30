// Explicit proposal validation on disposable schemas. No production migrations,
// owner writer, current-version HTTP receiver or Crew transport is installed.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID,randomBytes}=require('node:crypto');
const {readFileSync,readdirSync}=require('node:fs');
const {join}=require('node:path');
const {Pool}=require('pg');
const {applyMigrations,migrationPlan}=require('../dist/migrations');
const {Contracts}=require('../dist/contracts');
const {crewRevisionToken}=require('../dist/crew-revision-token');
const token=prefix=>prefix+'.'+randomBytes(32).toString('base64url');
test('revision token syntax is canonical, domain separated and never converted from native versions',()=>{
 for(const [kind,prefix] of [['SHIFT','gzs1'],['ASSIGNMENT','gza1'],['CONTRACT','gzc1']]){
  for(const value of [token(prefix),prefix+'.'+Buffer.alloc(32).toString('base64url'),prefix+'.'+Buffer.alloc(32,255).toString('base64url')])assert.equal(crewRevisionToken(kind,value),value);
  const zeros=Buffer.alloc(32).toString('base64url');
  for(const bad of [null,1,'1',prefix+'.'+zeros+'=',prefix+'.'+zeros.slice(0,-1)+'B',prefix+'.'+zeros.slice(1),prefix.toUpperCase()+'.'+zeros,' '+prefix+'.'+zeros,prefix+'.'+zeros+'\n',prefix+'.'+zeros.slice(0,-1)+'+',token(prefix==='gzs1'?'gza1':'gzs1')])assert.throws(()=>crewRevisionToken(kind,bad),e=>e.getStatus()===400&&e.getResponse().code==='INVALID_REQUEST');
 }
 assert.throws(()=>crewRevisionToken('UNAPPROVED',token('gzs1')));
});

test('unregistered shift/association SQL proposals enforce local bindings and immutable version history',async t=>{
 const url=new URL(process.env.CONTRACT_TEST_DATABASE_URL);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/gigzlk_contract_transport_test');
 const admin=new Pool({connectionString:url.href}),suffix=randomBytes(8).toString('hex'),marketSchema='shift_market_'+suffix,contractSchema='shift_contract_'+suffix;
 await admin.query('CREATE SCHEMA '+marketSchema);await admin.query('CREATE SCHEMA '+contractSchema);
 const scoped=schema=>{const u=new URL(url);u.searchParams.set('options','-c search_path='+schema);return u;};
 const market=new Pool({connectionString:scoped(marketSchema).href}),contract=new Pool({connectionString:scoped(contractSchema).href});
 const bad=code=>e=>e.code===code;
 try{
  const migrations=join(__dirname,'../../marketplace/migrations');
  for(const name of readdirSync(migrations).filter(name=>/^\d{3}_.*\.sql$/.test(name)).sort())await market.query(readFileSync(join(migrations,name),'utf8'));
  await applyMigrations({connectionString:scoped(contractSchema).href});
  await t.test('normal migration plans exclude proposal directories and create no candidate tables',async()=>{
   assert.equal(migrationPlan().length,4);assert.equal(migrationPlan().some(x=>x.name.includes('crew')),false);
   assert.equal((await contract.query("SELECT to_regclass('contract_crew_owner_association') AS name")).rows[0].name,null);
   assert.equal((await market.query("SELECT to_regclass('marketplace_shift') AS name")).rows[0].name,null);
  });
  await market.query(readFileSync(join(__dirname,'../../marketplace/schema-proposals/008_marketplace_shift.sql'),'utf8'));
  await contract.query(readFileSync(join(__dirname,'../schema-proposals/005_crew_owner_association.sql'),'utf8'));
  // Explicit disposable owner-fixture budget; ordinary runtime stays disabled.
  await market.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true');
  const publisher=randomUUID(),worker=randomUUID(),job=randomUUID(),shift=randomUUID(),shiftEpoch=randomUUID(),contractEpoch=randomUUID();
  await market.query(`INSERT INTO marketplace_job(id,publisher_id,request_id,title,description,budget_minor,original_title,original_description,original_budget_minor)
    VALUES($1,$2,$3,'Fixture','Synthetic',100,'Fixture','Synthetic',100)`,[job,publisher,randomUUID()]);
  const shiftToken=token('gzs1');
  await t.test('shift identity has a Job FK and tokens bind immutable snapshots/native revisions',async()=>{
   await assert.rejects(()=>market.query('INSERT INTO marketplace_shift(id,job_id) VALUES($1,$2)',[randomUUID(),randomUUID()]),bad('23503'));
   await market.query('INSERT INTO marketplace_shift(id,job_id) VALUES($1,$2)',[shift,job]);
   const insert=(revision,value)=>market.query('INSERT INTO marketplace_shift_version(shift_id,native_revision,job_revision,owner_epoch,snapshot,shift_revision_token) VALUES($1,$2,1,$3,$4,$5)',[shift,revision,shiftEpoch,{fixture:'not an approved business snapshot'},value]);
   await insert(1,shiftToken);
   await assert.rejects(()=>insert(2,shiftToken),bad('23505'));
   await assert.rejects(()=>insert(2,token('gza1')),bad('23514'));
   await assert.rejects(()=>insert(2,'gzs1.'+'A'.repeat(42)+'B'),bad('23514'));
   await assert.rejects(()=>market.query('UPDATE marketplace_shift_version SET snapshot=$2 WHERE shift_id=$1',[shift,{changed:true}]),bad('P0001'));
   await assert.rejects(()=>market.query('DELETE FROM marketplace_shift_version WHERE shift_id=$1',[shift]),bad('P0001'));
   await market.query('INSERT INTO marketplace_shift_current VALUES($1,1)',[shift]);
   await assert.rejects(()=>market.query('UPDATE marketplace_shift_current SET native_revision=2 WHERE shift_id=$1',[shift]),bad('23503'));
   await insert(2,token('gzs1'));await market.query('UPDATE marketplace_shift_current SET native_revision=2 WHERE shift_id=$1',[shift]);
   await assert.rejects(()=>market.query('UPDATE marketplace_shift_current SET native_revision=1 WHERE shift_id=$1',[shift]),bad('P0001'));
   await assert.rejects(()=>market.query('DELETE FROM marketplace_shift_current WHERE shift_id=$1',[shift]),bad('P0001'));
   assert.equal((await market.query('SELECT count(*)::int n FROM marketplace_shift_version WHERE shift_id=$1',[shift])).rows[0].n,2);
  });
  const offer={id:randomUUID(),jobId:job,applicationId:randomUUID(),publisherId:publisher,workerId:worker,jobRevision:1,applicationRevision:2,revision:2,
   state:'ACCEPTED',terms:'Synthetic accepted snapshot',grossMinor:'100',currency:'LKR',acceptedAt:new Date().toISOString()};
  const native=new Contracts(contract,{async resolveAcceptedOffer(){return offer;}},{async requireOperation(){}});
  const recorded=await native.recordAcceptedOffer('EXPLICIT_OPERATOR_FIXTURE',offer.id);
  const assignmentToken=token('gza1'),acceptedToken=token('gzc1');
  const revisionRow={contract_id:recorded.contractId,assignment_id:recorded.assignmentId,offer_id:offer.id,publisher_id:publisher,worker_id:worker,
   assignment_revision:1,accepted_contract_revision:1,assignment_token:assignmentToken,accepted_contract_token:acceptedToken,owner_epoch:contractEpoch};
  const insert=(table,record)=>{const keys=Object.keys(record);return contract.query('INSERT INTO '+table+'('+keys.join(',')+') VALUES('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(record));};
  await t.test('Contract token pairs bind the exact local native record and cannot cross domains or mutate',async()=>{
   await assert.rejects(()=>insert('contract_crew_revision_binding',{...revisionRow,assignment_id:randomUUID()}),bad('23503'));
   await assert.rejects(()=>insert('contract_crew_revision_binding',{...revisionRow,assignment_token:shiftToken}),bad('23514'));
   await assert.rejects(()=>insert('contract_crew_revision_binding',{...revisionRow,accepted_contract_revision:2}),bad('23514'));
   await insert('contract_crew_revision_binding',revisionRow);
   await assert.rejects(()=>contract.query('UPDATE contract_crew_revision_binding SET assignment_token=$1',[token('gza1')]),bad('P0001'));
  });
  const operation=randomUUID(),association={caller_issuer:'urn:gigzlk:local:service:crew-dispatch',caller_subject:'urn:gigzlk:local:service:crew-dispatch',
   caller_audience:'urn:gigzlk:local:contract',caller_scope:'isolated-fixture',operation_id:operation,request_id:randomUUID(),invitation_id:randomUUID(),
   requester_id:publisher,role_id:randomUUID(),shift_id:shift,native_shift_revision:1,shift_revision_token:shiftToken,shift_owner_epoch:shiftEpoch,
   job_id:job,job_revision:1,application_id:offer.applicationId,application_revision:2,offer_id:offer.id,offer_revision:2,
   contract_id:recorded.contractId,assignment_id:recorded.assignmentId,publisher_id:publisher,worker_id:worker,assignment_revision:1,
   accepted_contract_revision:1,assignment_token:assignmentToken,accepted_contract_token:acceptedToken,contract_owner_epoch:contractEpoch};
  await t.test('association checks copied native owner facts and the exact token/party FK',async()=>{
   for(const changed of [{job_id:randomUUID()},{application_id:randomUUID()},{job_revision:2},{offer_revision:3},{worker_id:randomUUID()}])await assert.rejects(()=>insert('contract_crew_owner_association',{...association,...changed}),bad('23514'));
   await assert.rejects(()=>insert('contract_crew_owner_association',{...association,assignment_token:token('gza1')}),bad('23503'));
   await assert.rejects(()=>insert('contract_crew_owner_association',{...association,contract_owner_epoch:randomUUID()}),bad('23503'));
   await assert.rejects(()=>insert('contract_crew_owner_association',{...association,shift_revision_token:acceptedToken}),bad('23514'));
   await insert('contract_crew_owner_association',association);
  });
  await t.test('original operation identity survives changed-binding conflicts with no replace/update/delete',async()=>{
   await assert.rejects(()=>insert('contract_crew_owner_association',{...association,shift_id:randomUUID()}),bad('23505'));
   const retained=(await contract.query('SELECT shift_id,shift_revision_token FROM contract_crew_owner_association WHERE operation_id=$1',[operation])).rows[0];
   assert.equal(retained.shift_id,shift);assert.equal(retained.shift_revision_token,shiftToken);
   await assert.rejects(()=>contract.query('UPDATE contract_crew_owner_association SET shift_id=$1',[randomUUID()]),bad('P0001'));
   await assert.rejects(()=>contract.query('DELETE FROM contract_crew_owner_association'),bad('P0001'));
   assert.equal((await contract.query('SELECT count(*)::int n FROM contract_crew_owner_association')).rows[0].n,1);
   const functions=await contract.query('SELECT prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1',[contractSchema]);
   assert.ok(functions.rows.every(row=>row.prosecdef===false));
  });
 }finally{await market.end();await contract.end();try{await admin.query('DROP SCHEMA '+marketSchema+' CASCADE');await admin.query('DROP SCHEMA '+contractSchema+' CASCADE');}finally{await admin.end();}}
});
