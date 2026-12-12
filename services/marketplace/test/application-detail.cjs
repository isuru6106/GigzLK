const assert=require('node:assert/strict');
const {generateKeyPairSync,randomUUID,sign}=require('node:crypto');
const {test}=require('node:test');
const {Pool}=require('pg');
const {NestFactory}=require('@nestjs/core');
const {ForbiddenException,ServiceUnavailableException}=require('@nestjs/common');
const {JobPublication,ApplicationSubmission,ApplicationManagement}=require('../dist/marketplace');
const {Offers}=require('../dist/offers');
const {MarketplaceHttpModule}=require('../dist/marketplace-http.module');
const {applyMigrations}=require('../dist/migrations');

test('exact application detail through participant-scoped persistence and HTTP',async t=>{
  const url=new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);assert.equal(url.pathname,'/gigzlk_marketplace_test');
  const admin=new Pool({connectionString:url.href}),schema='application_detail_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE SCHEMA '+schema);url.searchParams.set('options','-c search_path='+schema);
  const pool=new Pool({connectionString:url.href});let app;
  const actor=()=>({accountId:randomUUID(),audience:'MARKETPLACE'}),publisher=actor(),worker=actor(),other=actor();
  try{
    await applyMigrations({connectionString:url.href});
    await pool.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000 WHERE id=true'); // Owned synthetic fixture budget.
    const jobs=new JobPublication(pool),submit=new ApplicationSubmission(pool),manage=new ApplicationManagement(pool),offers=new Offers(pool);
    async function create(p=publisher,w=worker){
      const job=await jobs.publish(p,{requestId:randomUUID(),title:'Application fixture',description:'Synthetic job',budgetMinor:100});
      const application=await submit.submit(w,{jobId:job.id,message:'Synthetic application'});return {job,application};
    }
    const pending=await create(),shortlisted=await create(),withdrawn=await create(),rejected=await create(),accepted=await create(),foreign=await create(other,actor());
    await manage.transition(publisher,shortlisted.application.id,1,'SHORTLIST');
    await manage.transition(worker,withdrawn.application.id,1,'WITHDRAW');
    await manage.transition(publisher,rejected.application.id,1,'REJECT');
    const offer=await offers.create(publisher,{requestId:randomUUID(),applicationId:accepted.application.id,expectedJobRevision:1,expectedApplicationRevision:1,terms:'Synthetic terms',grossMinor:'100',currency:'LKR',expiresAt:new Date(Date.now()+3600000).toISOString()});
    await offers.decide(worker,offer.id,1,'ACCEPT');await jobs.close(publisher,withdrawn.job.id,1);
    const fixtures=[[pending,'SUBMITTED'],[shortlisted,'SHORTLISTED'],[withdrawn,'WITHDRAWN'],[rejected,'REJECTED'],[accepted,'ACCEPTED']];
    await t.test('reads only the bound applicant or job publisher and preserves existing states/history',async()=>{
      for(const [fixture,state] of fixtures){
        const one=await manage.read(worker,fixture.application.id),two=await manage.read(publisher,fixture.application.id);
        assert.deepEqual(one,two);assert.equal(one.state,state);
        assert.deepEqual(Object.keys(one).sort(),['applicantId','id','jobId','jobRevision','message','revision','state','submittedAt']);
      }
      const concealed=async(principal,id)=>{try{await manage.read(principal,id);assert.fail('Expected concealed result');}catch(error){assert.equal(error.getStatus(),404);return error.getResponse();}};
      assert.deepEqual(await concealed(other,pending.application.id),await concealed(other,randomUUID()));
      await concealed(worker,foreign.application.id);await concealed(publisher,foreign.application.id);
    });
    await t.test('reads current revisions without cached state or modifying the application',async()=>{
      assert.equal((await manage.read(worker,pending.application.id)).revision,1);
      await manage.transition(publisher,pending.application.id,1,'SHORTLIST');
      const current=await manage.read(worker,pending.application.id);assert.equal(current.revision,2);assert.equal(current.state,'SHORTLISTED');
      assert.deepEqual(await manage.read(worker,pending.application.id),current);
    });
    await t.test('rejects invalid proof/IDs before storage and conceals database diagnostics',async()=>{
      let calls=0;const guarded=new ApplicationManagement({query(){calls++;throw new Error('private SQL marker');}});
      await assert.rejects(()=>guarded.read({...worker,audience:'ADMIN'},pending.application.id),e=>e.getStatus()===401);
      for(const id of [null,42,[],"' OR true --"])await assert.rejects(()=>guarded.read(worker,id),e=>e.getStatus()===400);
      assert.equal(calls,0);await assert.rejects(()=>guarded.read(worker,pending.application.id),e=>e.getStatus()===503&&e.getResponse().code==='MARKETPLACE_UNAVAILABLE'&&!JSON.stringify(e.getResponse()).includes('private SQL marker'));
    });
    const issuer='urn:test:application-detail',{privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});let mode='allow';const checks=[];
    app=await NestFactory.create(MarketplaceHttpModule.withOptions({pool,issuer,keys:{async get(kid){return kid==='application-test'?publicKey:null;}},writeAuthority:{async requireWrite(principal,operation){checks.push({principal,operation});if(mode==='deny')throw new ForbiddenException();if(mode==='unavailable')throw new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});}}}),{logger:false,abortOnError:false});
    await app.listen(0,'127.0.0.1');const base=(await app.getUrl())+'/internal/v1/marketplace/applications/';
    const token=principal=>{const now=Math.floor(Date.now()/1000),encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');const input=encode({alg:'RS256',typ:'at+jwt',kid:'application-test'})+'.'+encode({iss:issuer,sub:principal.accountId,sid:randomUUID(),aud:'marketplace',jti:randomUUID().replaceAll('-',''),iat:now,exp:now+300,auth_time:now-1,amr:['pwd']});return input+'.'+sign('sha256',Buffer.from(input),privateKey).toString('base64url');};
    const get=async(id,principal=worker,credential=token(principal))=>{const response=await fetch(base+id,{headers:credential?{Authorization:'Bearer '+credential}:{}});return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};};
    await t.test('HTTP returns exact participant data and keeps the existing me-list route working',async()=>{
      const result=await get(shortlisted.application.id);assert.equal(result.status,200);assert.equal(result.cache,'no-store');assert.equal(result.body.state,'SHORTLISTED');
      assert.equal(checks.at(-1).operation,'READ_APPLICATIONS');assert.equal(checks.at(-1).principal.accountId,worker.accountId);
      assert.deepEqual((await get(shortlisted.application.id,publisher)).body,result.body);
      const hidden=await get(shortlisted.application.id,other),missing=await get(randomUUID(),other);assert.equal(hidden.status,404);assert.deepEqual(hidden.body,missing.body);
      assert.equal((await get('me')).status,200);assert.ok(Array.isArray((await get('me')).body.items));
      for(const query of ['?applicantId='+other.accountId,'?publisherId='+other.accountId,'?limit=1'])assert.equal((await get(shortlisted.application.id+query)).status,400);
      assert.equal((await get('bad-id')).status,400);
    });
    await t.test('HTTP denies missing/invalid sessions, absent permission and unavailable authority',async()=>{
      assert.equal((await get(shortlisted.application.id,worker,null)).status,401);assert.equal((await get(shortlisted.application.id,worker,'bad')).status,401);
      mode='deny';assert.equal((await get(shortlisted.application.id)).status,403);mode='unavailable';const result=await get(shortlisted.application.id);assert.equal(result.status,503);assert.equal(result.cache,'no-store');
    });
  }finally{if(app)await app.close();await pool.end();await admin.end();}
});
