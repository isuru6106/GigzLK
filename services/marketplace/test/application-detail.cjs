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
    const emptyJob=await jobs.publish(publisher,{requestId:randomUUID(),title:'Owned empty job',description:'Synthetic job',budgetMinor:100});
    await t.test('owner lists preserve all application states and distinguish authorized empty from concealed jobs',async()=>{
      const own=await manage.listOwn(worker);assert.equal(own.items.length,5);
      assert.deepEqual(own.items.map(row=>row.id),own.items.map(row=>row.id).sort());
      for(const [fixture,state] of fixtures){
        const page=await manage.listForJob(publisher,fixture.job.id);
        assert.equal(page.items.length,1);assert.equal(page.items[0].state,state);assert.equal(page.items[0].applicantId,worker.accountId);
      }
      assert.deepEqual(await manage.listForJob(publisher,emptyJob.id),{items:[],nextCursor:null});
      assert.deepEqual(await manage.listOwn(actor()),{items:[],nextCursor:null});
      const concealed=async(id)=>{try{await manage.listForJob(other,id);assert.fail('Expected concealed job');}catch(error){assert.equal(error.getStatus(),404);return error.getResponse();}};
      assert.deepEqual(await concealed(emptyJob.id),await concealed(randomUUID()));
      await assert.rejects(()=>manage.listForJob(worker,pending.job.id),e=>e.getStatus()===404);
    });
    await t.test('application list pagination is bounded, stable and does not bypass ownership',async()=>{
      const ids=[],seen=new Set();let after;
      do{const page=await manage.listOwn(worker,2,after);assert.ok(page.items.length<=2);for(const row of page.items){assert.equal(seen.has(row.id),false);seen.add(row.id);ids.push(row.id);}after=page.nextCursor;}while(after);
      assert.equal(ids.length,5);assert.deepEqual(ids,[...ids].sort());
      assert.deepEqual(await manage.listForJob(publisher,pending.job.id,1,pending.application.id),{items:[],nextCursor:null});
      assert.equal((await manage.listOwn(worker,100)).items.length,5);
      assert.equal((await manage.listForJob(publisher,pending.job.id,100)).items.length,1);
      const pagedJob=await jobs.publish(publisher,{requestId:randomUUID(),title:'Publisher page fixture',description:'Synthetic job',budgetMinor:100});
      for(let index=0;index<3;index++)await submit.submit(actor(),{jobId:pagedJob.id,message:'Synthetic application'});
      const first=await manage.listForJob(publisher,pagedJob.id,2),last=await manage.listForJob(publisher,pagedJob.id,2,first.nextCursor);
      assert.equal(first.items.length,2);assert.equal(first.nextCursor,first.items[1].id);assert.equal(last.items.length,1);assert.equal(last.nextCursor,null);assert.ok(last.items[0].id>first.nextCursor);
      for(const limit of [0,101,-1,1.5,'2',null]){
        await assert.rejects(()=>manage.listOwn(worker,limit),e=>e.getStatus()===400);
        await assert.rejects(()=>manage.listForJob(publisher,pending.job.id,limit),e=>e.getStatus()===400);
      }
      for(const cursor of ['invalid',[],[randomUUID()],42,null]){
        await assert.rejects(()=>manage.listOwn(worker,20,cursor),e=>e.getStatus()===400);
        await assert.rejects(()=>manage.listForJob(publisher,pending.job.id,20,cursor),e=>e.getStatus()===400);
      }
    });
    await t.test('list input failures precede storage and dependency errors are sanitized',async()=>{
      let calls=0;const unavailable=new ApplicationManagement({async query(){calls++;throw Error('PRIVATE_DATABASE_TOKEN');}});
      for(const invoke of [()=>unavailable.listOwn({...worker,audience:'ADMIN'}),()=>unavailable.listForJob({...publisher,audience:'ADMIN'},pending.job.id)])await assert.rejects(invoke,e=>e.getStatus()===401);
      for(const jobId of [null,42,[],[pending.job.id]])await assert.rejects(()=>unavailable.listForJob(publisher,jobId),e=>e.getStatus()===400);
      assert.equal(calls,0);
      for(const invoke of [()=>unavailable.listOwn(worker),()=>unavailable.listForJob(publisher,pending.job.id)]){
        await assert.rejects(invoke,e=>e.getStatus()===503&&e.getResponse().code==='MARKETPLACE_UNAVAILABLE'&&!JSON.stringify(e.getResponse()).includes('PRIVATE_DATABASE_TOKEN'));
      }
    });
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
    const issuer='urn:test:application-detail',{privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});let mode='allow',storageUnavailable=false;const checks=[];
    // Explicit service-authority fixture; real signatures, SQL and HTTP. Storage
    // failure injection is local to this module, without closing a shared pool.
    const httpPool={query(...args){if(storageUnavailable)return Promise.reject(Error('PRIVATE_DATABASE_TOKEN'));return pool.query(...args);}};
    app=await NestFactory.create(MarketplaceHttpModule.withOptions({pool:httpPool,issuer,keys:{async get(kid){return kid==='application-test'?publicKey:null;}},writeAuthority:{async requireWrite(principal,operation){checks.push({principal,operation});if(mode==='deny')throw new ForbiddenException();if(mode==='unavailable')throw new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});}}}),{logger:false,abortOnError:false});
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
      mode='deny';assert.equal((await get(shortlisted.application.id)).status,403);mode='unavailable';const result=await get(shortlisted.application.id);assert.equal(result.status,503);assert.equal(result.cache,'no-store');mode='allow';
    });
    const list=async(path,principal=worker,credential=token(principal))=>{const response=await fetch((await app.getUrl())+'/internal/v1/marketplace/'+path,{headers:credential?{Authorization:'Bearer '+credential}:{}});return{status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};};
    await t.test('HTTP owner pages allow real empty/history, conceal foreign/missing jobs and reject account selectors',async()=>{
      const own=await list('applications/me');assert.equal(own.status,200);assert.equal(own.body.items.length,5);assert.equal(own.cache,'no-store');
      const empty=await list('jobs/'+emptyJob.id+'/applications',publisher);assert.equal(empty.status,200);assert.deepEqual(empty.body,{items:[],nextCursor:null});
      const history=await list('jobs/'+withdrawn.job.id+'/applications',publisher);assert.equal(history.status,200);assert.equal(history.body.items[0].state,'WITHDRAWN');
      const hidden=await list('jobs/'+emptyJob.id+'/applications',other),missing=await list('jobs/'+randomUUID()+'/applications',other);assert.equal(hidden.status,404);assert.deepEqual(hidden.body,missing.body);
      for(const query of ['?accountId='+other.accountId,'?applicantId='+other.accountId,'?sort=id_desc','?limit=0','?limit=101','?limit=1&limit=2','?after=bad','?after='+randomUUID()+'&after='+randomUUID()]){
        assert.equal((await list('applications/me'+query)).status,400);
        assert.equal((await list('jobs/'+emptyJob.id+'/applications'+query,publisher)).status,400);
      }
      const page=await list('applications/me?limit=2');assert.equal(page.status,200);assert.equal(page.body.items.length,2);assert.equal(page.body.nextCursor,page.body.items[1].id);
      const next=await list('applications/me?limit=2&after='+page.body.nextCursor);assert.equal(next.status,200);assert.ok(next.body.items.every(row=>row.id>page.body.nextCursor));
    });
    await t.test('HTTP lists fail closed on unauthenticated/cross-account permission denial and database outage',async()=>{
      for(const [path,principal] of [['applications/me',worker],['jobs/'+pending.job.id+'/applications',publisher]]){
        assert.equal((await list(path,principal,null)).status,401);
        mode='deny';assert.equal((await list(path,other)).status,403);
        mode='unavailable';assert.equal((await list(path,principal)).status,503);mode='allow';
        storageUnavailable=true;const response=await list(path,principal);storageUnavailable=false;
        assert.equal(response.status,503);assert.equal(response.cache,'no-store');assert.deepEqual(response.body,{code:'MARKETPLACE_UNAVAILABLE',message:'Application list is unavailable.'});
      }
    });
  }finally{if(app)await app.close();await pool.end();try{await admin.query('DROP SCHEMA '+schema+' CASCADE');}finally{await admin.end();}}
});
