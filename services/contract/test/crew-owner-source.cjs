// Native Contract persistence with explicit synthetic shift/grant/Marketplace
// source fixtures. No wire registration, durable shift mapping or Crew adapter.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {randomUUID,randomBytes}=require('node:crypto');
const {Pool}=require('pg');
const {UnauthorizedException,ForbiddenException,ServiceUnavailableException,HttpException}=require('@nestjs/common');
const {CrewOwnerSource}=require('../dist/crew-owner-source');
const {Contracts}=require('../dist/contracts');
const {applyMigrations}=require('../dist/migrations');
const work=()=>({callerScope:'isolated-crew-owner',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),
 requesterId:randomUUID(),workerId:randomUUID(),roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:'original-opaque-version'});
const accepted=w=>({id:randomUUID(),jobId:randomUUID(),applicationId:randomUUID(),publisherId:w.requesterId,workerId:w.workerId,
 jobRevision:2,applicationRevision:3,revision:2,state:'ACCEPTED',terms:'Synthetic immutable accepted terms',grossMinor:'100',currency:'LKR',acceptedAt:new Date().toISOString()});
const association=(w,s)=>({work:w,handoff:{offerId:s.id,offerRevision:s.revision,contractRevision:1},jobId:s.jobId,applicationId:s.applicationId,
 jobRevision:s.jobRevision,applicationRevision:s.applicationRevision,publisherAccountId:s.publisherId,workerAccountId:s.workerId});
const expect=(status,code)=>e=>{assert.equal(e.getStatus(),status);assert.deepEqual(e.getResponse(),{code});return true;};
function fixture(w=work()){
 const offer=accepted(w),original=association(w,offer);let permitted=true,sourceValue=offer;
 const grants=new Map([['A',true],['B',true]]);
 const authority={async resolve(proof){
   if(!proof)throw new UnauthorizedException({code:'SESSION_INVALID',message:'PRIVATE_SESSION'});
   if(!grants.has(proof)||!permitted)throw new ForbiddenException('PRIVATE_PERMISSION');
   return{grantId:proof,grantVersion:1,association:original,check(_phase,e){assert.ok(Object.isFrozen(e));assert.ok(Object.isFrozen(e.work));
    if(!permitted||grants.get(e.grantId)!==true)throw new ForbiddenException('PRIVATE_REVOCATION');}};
 }};
 const source={async resolveAcceptedOffer(){return sourceValue;}};
 return{w,offer,original,authority,source,grants,deny(){permitted=false;},replace(v){sourceValue=v;}};
}

test('owner source defaults deny, validates exact existing work and never reaches SQL on invalid authority',async()=>{
 let sql=0;const pool={async query(){sql++;throw Error('Unexpected SQL');}},f=fixture();
 await assert.rejects(()=>new CrewOwnerSource(pool).read('A',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
 const source=new CrewOwnerSource(pool,f.authority,f.source);
 for(const malformed of [{...f.w,jobId:randomUUID()},{...f.w,shiftRevision:1},{...f.w,workerId:'bad'},{...f.w,callerScope:' whitespace'},null])await assert.rejects(()=>source.read('A',malformed),expect(400,'INVALID_REQUEST'));
 await assert.rejects(()=>source.read(null,f.w),expect(401,'SESSION_INVALID'));
 await assert.rejects(()=>source.read('UNREGISTERED',f.w),expect(403,'FORBIDDEN'));
 f.deny();await assert.rejects(()=>source.read('A',f.w),expect(403,'FORBIDDEN'));assert.equal(sql,0);
});
test('source sanitizes service proof/provider errors without falsely invalidating a user session',async()=>{
 for(const [status,code,result] of [[401,'SERVICE_AUTH_INVALID','DOMAIN_UNAVAILABLE'],[403,'SERVICE_ACCESS_DENIED','DOMAIN_UNAVAILABLE'],[401,'UNREVIEWED_CODE','DOMAIN_UNAVAILABLE'],[503,'PRIVATE_SQL','DOMAIN_UNAVAILABLE'],[404,'PRIVATE_LOOKUP','DOMAIN_UNAVAILABLE'],[409,'PRIVATE_CONFLICT','DOMAIN_UNAVAILABLE']]){
  const f=fixture(),source=new CrewOwnerSource({}, {async resolve(){throw new HttpException({code,message:'PRIVATE_DETAIL'},status);}},f.source);
  await assert.rejects(()=>source.read('A',f.w),expect(503,result));
 }
});
test('changed original operation/party/job/version associations conflict without SQL or new identities',async()=>{
 const f=fixture();let sql=0;const source=new CrewOwnerSource({async query(){sql++;}},f.authority,f.source);
 for(const key of Object.keys(f.w)){
  const changed={...f.w,[key]:key==='callerScope'?'another-caller':key==='shiftRevision'?'different-version':randomUUID()};
  await assert.rejects(()=>source.read('A',changed),expect(409,'CONFLICT'));
 }
 for(const patch of [{jobId:randomUUID()},{applicationId:randomUUID()},{publisherId:randomUUID()},{workerId:randomUUID()},
   {jobRevision:4},{applicationRevision:4},{revision:3}]){
  f.replace({...f.offer,...patch});await assert.rejects(()=>source.read('A',f.w),expect(409,'CONFLICT'));
 }
 f.replace(f.offer);f.original.handoff.contractRevision=2;
 await assert.rejects(()=>source.read('A',f.w),expect(409,'CONFLICT'));
 assert.equal(sql,0);
});
test('authorized missing association, async local policy and malformed owner evidence remain fail closed',async()=>{
 const f=fixture();let sql=0;
 const pool={async query(){sql++;}},base=await f.authority.resolve('A');
 await assert.rejects(()=>new CrewOwnerSource(pool,{async resolve(){return{...base,association:null};}},f.source).read('A',f.w),expect(404,'NOT_FOUND'));
 for(const associationValue of [{...f.original,extra:true},{...f.original,handoff:{offerId:'bad'}},{...f.original,work:{...f.w,extra:true}}]){
  await assert.rejects(()=>new CrewOwnerSource(pool,{async resolve(){return{...base,association:associationValue};}},f.source).read('A',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
 }
 await assert.rejects(()=>new CrewOwnerSource(pool,{async resolve(){return{...base,check:async()=>{}};}},f.source).read('A',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
 f.replace({...f.offer,state:'PENDING'});await assert.rejects(()=>new CrewOwnerSource(pool,f.authority,f.source).read('A',f.w),expect(503,'DOMAIN_UNAVAILABLE'));assert.equal(sql,0);
});
test('deadline retains all four permits until ignored-abort work settles, with no late SQL or unhandled rejection',async()=>{
 const f=fixture(),pending=[];let sql=0;
 const source=new CrewOwnerSource({async query(){sql++;}},f.authority,{resolveAcceptedOffer(){return new Promise((resolve,reject)=>pending.push({resolve,reject}));}},20);
 await Promise.all(Array.from({length:4},()=>assert.rejects(()=>source.read('A',f.w),expect(503,'DOMAIN_UNAVAILABLE'))));
 await assert.rejects(()=>source.read('A',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
 pending.forEach((p,i)=>i%2?p.reject(Error('PRIVATE_LATE_ERROR')):p.resolve(f.offer));
 await new Promise(r=>setImmediate(r));assert.equal(sql,0);
});

test('native PostgreSQL owner read is idempotent, scope-bound and current through lock waits',async t=>{
 const url=new URL(process.env.CONTRACT_TEST_DATABASE_URL);assert.equal(url.pathname,'/gigzlk_contract_transport_test');
 const owner=new Pool({connectionString:url.href}),schema='crew_source_'+randomBytes(8).toString('hex'),role='crew_owner_read_'+randomBytes(6).toString('hex');
 const password=randomBytes(24).toString('hex');let pool,runtime,roleCreated=false;
 await owner.query('CREATE SCHEMA '+schema);url.searchParams.set('options','-c search_path='+schema);
 try{
  await applyMigrations({connectionString:url.href});pool=new Pool({connectionString:url.href});
  const f=fixture(),native=new Contracts(pool,f.source,{async requireOperation(){}});
  const recorded=await native.recordAcceptedOffer('EXPLICIT_FIXTURE',f.offer.id);
  await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);roleCreated=true;
  await owner.query(`GRANT CONNECT ON DATABASE gigzlk_contract_transport_test TO ${role};GRANT USAGE ON SCHEMA ${schema} TO ${role};GRANT SELECT ON ${schema}.accepted_contract TO ${role}`);
  const restricted=new URL(url);restricted.username=role;restricted.password=password;
  runtime=new Pool({connectionString:restricted.href,max:2,connectionTimeoutMillis:1000,query_timeout:2000});
  const source=new CrewOwnerSource(runtime,f.authority,f.source);
  await t.test('SELECT-only native evidence yields the same IDs/integers on exact retries without assignment creation',async()=>{
   const a=await source.read('A',f.w),b=await source.read('A',f.w);assert.deepEqual(a,b);
   assert.equal(a.assignment.assignmentId,recorded.assignmentId);assert.equal(a.assignment.contractId,recorded.contractId);
   assert.equal(typeof a.assignment.revision,'number');assert.equal(typeof a.assignment.acceptedContractRevision,'number');
   assert.equal(Object.hasOwn(a,'confirmation'),false);assert.equal(Object.hasOwn(a,'status'),false);
   assert.equal(JSON.stringify(a).includes(f.offer.terms),false);assert.equal((await pool.query('SELECT count(*)::int n FROM accepted_contract')).rows[0].n,1);
   await assert.rejects(()=>runtime.query('DELETE FROM accepted_contract'),e=>e.code==='42501');
  });
  await t.test('absent native contract and changed accepted snapshot do not authorize creation/replacement',async()=>{
   const absent=fixture();await assert.rejects(()=>new CrewOwnerSource(runtime,absent.authority,absent.source).read('A',absent.w),expect(404,'NOT_FOUND'));
   f.replace({...f.offer,terms:'Changed retained snapshot'});await assert.rejects(()=>source.read('A',f.w),expect(409,'CONFLICT'));f.replace(f.offer);
   assert.equal((await pool.query('SELECT count(*)::int n FROM accepted_contract')).rows[0].n,1);
  });
  await t.test('revoking grant A during a real SQL lock wait withholds A while independent B still works',async()=>{
   const lock=await pool.connect();let pending,capturedGrant;
   const racing=new CrewOwnerSource(runtime,{async resolve(...args){capturedGrant=await f.authority.resolve(...args);return capturedGrant;}},f.source);
   try{
    await lock.query('BEGIN');await lock.query('LOCK TABLE accepted_contract IN ACCESS EXCLUSIVE MODE');
    pending=racing.read('A',f.w).then(value=>({value}),error=>({error}));
    let blocked=false;const until=Date.now()+1000;
    while(Date.now()<until){const state=await owner.query("SELECT 1 FROM pg_stat_activity WHERE usename=$1 AND wait_event_type='Lock' AND query LIKE '%crew_owner_source_read%'",[role]);if(state.rows.length){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}
    assert.equal(blocked,true);capturedGrant.grantId='B';capturedGrant.grantVersion=2;
    f.grants.set('A',false);await lock.query('COMMIT');
    expect(403,'FORBIDDEN')((await pending).error);assert.equal((await source.read('B',f.w)).assignment.assignmentId,recorded.assignmentId);
   }finally{await lock.query('ROLLBACK');lock.release();await pending;}
  });
  await t.test('SQL and source dependency failures return sanitized unavailable, never a false absence',async()=>{
   await assert.rejects(()=>new CrewOwnerSource({async query(){throw Error('PRIVATE_DB');}},f.authority,f.source).read('B',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
   await assert.rejects(()=>new CrewOwnerSource(runtime,f.authority,{async resolveAcceptedOffer(){throw Error('PRIVATE_UPSTREAM');}}).read('B',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
   await assert.rejects(()=>new CrewOwnerSource(runtime,f.authority,{async resolveAcceptedOffer(){throw new HttpException({code:'PRIVATE_MISSING'},404);}}).read('B',f.w),expect(503,'DOMAIN_UNAVAILABLE'));
  });
 }finally{await runtime?.end();await pool?.end();await owner.query('DROP SCHEMA '+schema+' CASCADE');if(roleCreated){await owner.query('DROP OWNED BY '+role);await owner.query('DROP ROLE '+role);}await owner.end();}
});
