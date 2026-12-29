const assert=require('node:assert/strict');
const {generateKeyPairSync,randomUUID,sign}=require('node:crypto');
const {test}=require('node:test');
const {Pool}=require('pg');
const {NestFactory}=require('@nestjs/core');
const {ForbiddenException,ServiceUnavailableException}=require('@nestjs/common');
const {JobPublication,ApplicationSubmission}=require('../dist/marketplace');
const {Offers}=require('../dist/offers');
const {MarketplaceHttpModule}=require('../dist/marketplace-http.module');
const {applyMigrations}=require('../dist/migrations');

test('participant offer inbox through PostgreSQL and authorized HTTP',async t=>{
  const url=new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);assert.equal(url.pathname,'/gigzlk_marketplace_test');
  const admin=new Pool({connectionString:url.href});const schema='offer_list_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE SCHEMA '+schema);url.searchParams.set('options','-c search_path='+schema);
  const pool=new Pool({connectionString:url.href});let app;
  const principal=()=>({accountId:randomUUID(),audience:'MARKETPLACE'});
  const publisher=principal(),worker=principal(),otherPublisher=principal(),otherWorker=principal(),stranger=principal();
  try{
    await applyMigrations({connectionString:url.href});
    await pool.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000 WHERE id=true'); // Owned synthetic fixture budget.
    const jobs=new JobPublication(pool),applications=new ApplicationSubmission(pool),offers=new Offers(pool);
    async function create(p,w){
      const job=await jobs.publish(p,{requestId:randomUUID(),title:'Inbox fixture',description:'Synthetic offer fixture',budgetMinor:100});
      const application=await applications.submit(w,{jobId:job.id,message:'Synthetic application'});
      return offers.create(p,{requestId:randomUUID(),applicationId:application.id,expectedJobRevision:1,expectedApplicationRevision:1,
        terms:'Synthetic immutable terms',grossMinor:'100',currency:'LKR',expiresAt:new Date(Date.now()+3600000).toISOString()});
    }
    const pending=await create(publisher,worker),accepted=await create(publisher,worker),declined=await create(publisher,otherWorker);
    const cross=await create(otherPublisher,worker),hidden=await create(otherPublisher,stranger);
    await offers.decide(worker,accepted.id,1,'ACCEPT');await offers.decide(otherWorker,declined.id,1,'DECLINE');
    // Historical fixture respects immutable terms: no expiry/lifecycle UPDATE.
    const expiredId=randomUUID();
    await pool.query(`INSERT INTO marketplace_offer (id,request_id,job_id,application_id,publisher_id,worker_id,job_revision,application_revision,
      terms,gross_minor,currency,expires_at,created_at) SELECT $1,$2,job_id,application_id,publisher_id,worker_id,job_revision,application_revision,
      terms,gross_minor,currency,clock_timestamp()-interval '1 hour',clock_timestamp()-interval '2 hours' FROM marketplace_offer WHERE id=$3`,[expiredId,randomUUID(),pending.id]);
    const ids=rows=>rows.map(row=>row.id).sort();
    const publisherIds=[pending.id,accepted.id,declined.id,expiredId].sort(),workerIds=[pending.id,accepted.id,cross.id,expiredId].sort();
    await t.test('isolates participants and returns existing lifecycle history with expiry metadata',async()=>{
      const pub=await offers.listOwn(publisher),work=await offers.listOwn(worker);
      assert.deepEqual(ids(pub.items),publisherIds);assert.deepEqual(ids(work.items),workerIds);
      assert.equal(pub.items.find(row=>row.id===expiredId).expired,true);assert.equal(pub.items.find(row=>row.id===expiredId).state,'PENDING');
      assert.equal(pub.items.find(row=>row.id===accepted.id).expired,false);
      assert.deepEqual((await offers.listOwn({...stranger,accountId:randomUUID()})).items,[]);
      assert.equal(pub.items.some(row=>row.id===hidden.id),false);
      assert.equal(Object.hasOwn(pub.items[0],'payload'),false);
      for(const row of pub.items)assert.equal(typeof row.grossMinor,'string');
    });
    await t.test('paginates deterministically without granting access through a cursor',async()=>{
      let cursor;const found=[];
      do{const page=await offers.listOwn(worker,1,cursor);found.push(...page.items.map(row=>row.id));cursor=page.nextCursor;}while(cursor);
      assert.deepEqual(found,workerIds);assert.equal(new Set(found).size,found.length);
      const foreignCursor=await offers.listOwn(publisher,100,hidden.id);assert.ok(foreignCursor.items.every(row=>row.publisherId===publisher.accountId));
    });
    await t.test('rejects invalid identity/pagination before storage and conceals database diagnostics',async()=>{
      let queries=0;const guarded=new Offers({query(){queries++;throw new Error('private SQL detail');}});
      await assert.rejects(()=>guarded.listOwn({...worker,audience:'ADMIN'}),e=>e.getStatus()===401);
      for(const limit of [0,101,NaN,1.5])await assert.rejects(()=>guarded.listOwn(worker,limit),e=>e.getStatus()===400);
      for(const after of [null,42,[],"' OR true --"])await assert.rejects(()=>guarded.listOwn(worker,20,after),e=>e.getStatus()===400);
      assert.equal(queries,0);await assert.rejects(()=>guarded.listOwn(worker),e=>e.getStatus()===503&&e.getResponse().code==='MARKETPLACE_UNAVAILABLE'&&!JSON.stringify(e.getResponse()).includes('private SQL detail'));
    });
    await t.test('detail reads preserve participant history and conceal foreign/missing records equally',async()=>{
      for(const id of [pending.id,accepted.id,declined.id,expiredId]){
        const pub=await offers.read(publisher,id);
        const party=id===declined.id?otherWorker:worker;
        assert.deepEqual(await offers.read(party,id),pub);
        assert.equal(pub.id,id);assert.equal(pub.currency,'LKR');assert.equal(typeof pub.grossMinor,'string');
      }
      assert.equal((await offers.read(worker,expiredId)).expired,true);
      assert.equal((await offers.read(worker,expiredId)).state,'PENDING');
      assert.equal((await offers.read(worker,accepted.id)).expired,false);
      const concealed=async(id)=>{try{await offers.read(otherPublisher,id);assert.fail('Expected concealed offer');}catch(error){assert.equal(error.getStatus(),404);return error.getResponse();}};
      assert.deepEqual(await concealed(pending.id),await concealed(randomUUID()));
      await assert.rejects(()=>offers.read(worker,hidden.id),e=>e.getStatus()===404);
    });
    await t.test('detail input failures precede storage and provider exceptions become fixed 503 errors',async()=>{
      let queries=0;const guarded=new Offers({async query(){queries++;throw Object.assign(Error('PRIVATE_SQL_TOKEN'),{code:'PRIVATE_CODE',detail:'PRIVATE_ACCOUNT'});}});
      for(const actor of [null,{...worker,audience:'ADMIN'},{...worker,accountId:'invalid'}])await assert.rejects(()=>guarded.read(actor,pending.id),e=>e.getStatus()===401);
      for(const id of [null,42,[],[pending.id],"' OR true --"])await assert.rejects(()=>guarded.read(worker,id),e=>e.getStatus()===400);
      assert.equal(queries,0);
      await assert.rejects(()=>guarded.read(worker,pending.id),e=>{
        assert.equal(e.getStatus(),503);assert.deepEqual(e.getResponse(),{code:'MARKETPLACE_UNAVAILABLE',message:'Offer lookup is unavailable.'});return true;
      });
    });
    const issuer='urn:test:offer-list',{privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});let mode='allow',storageUnavailable=false;const checked=[];
    // Explicit admission fixture; real signature/participant SQL/HTTP. Injected
    // failures are local to this module, never a shared pool or real authority.
    const httpPool={query(...args){if(storageUnavailable)return Promise.reject(Error('PRIVATE_STORAGE_TOKEN'));return pool.query(...args);}};
    app=await NestFactory.create(MarketplaceHttpModule.withOptions({pool:httpPool,issuer,keys:{async get(kid){return kid==='offer-list'?publicKey:null;}},
      writeAuthority:{async requireWrite(actor,operation){checked.push({actor,operation});if(mode==='deny')throw new ForbiddenException();if(mode==='unavailable')throw new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});if(mode==='provider-error')throw Error('PRIVATE_UPSTREAM_TOKEN');}},
    }),{logger:false,abortOnError:false});await app.listen(0,'127.0.0.1');const base=(await app.getUrl())+'/internal/v1/marketplace/offers';
    const token=(account,patch={})=>{const now=Math.floor(Date.now()/1000),encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
      const input=encode({alg:'RS256',typ:'at+jwt',kid:'offer-list'})+'.'+encode({iss:issuer,sub:account,sid:randomUUID(),aud:'marketplace',jti:randomUUID().replaceAll('-',''),iat:now,exp:now+300,auth_time:now-1,amr:['pwd'],...patch});
      return input+'.'+sign('sha256',Buffer.from(input),privateKey).toString('base64url');};
    const get=async(query='',credential=token(worker.accountId))=>{const response=await fetch(base+query,{headers:credential?{Authorization:'Bearer '+credential}:{}});return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};};
    await t.test('HTTP uses the existing offer read authority and rejects account/filter injection',async()=>{
      const result=await get();assert.equal(result.status,200);assert.equal(result.cache,'no-store');assert.deepEqual(ids(result.body.items),workerIds);
      assert.equal(checked.at(-1).operation,'READ_APPLICATIONS');assert.equal(checked.at(-1).actor.accountId,worker.accountId);
      assert.deepEqual(ids((await get('',token(publisher.accountId))).body.items),publisherIds);
      for(const query of ['?workerId='+stranger.accountId,'?publisherId='+otherPublisher.accountId,'?state=ACCEPTED','?limit=101','?after=bad','?limit=1&limit=2'])assert.equal((await get(query)).status,400);
    });
    await t.test('HTTP fails closed on invalid sessions, denied permission and unavailable authority',async()=>{
      assert.equal((await get('',null)).status,401);assert.equal((await get('','invalid')).status,401);
      mode='deny';assert.equal((await get()).status,403);mode='unavailable';const result=await get();assert.equal(result.status,503);assert.equal(result.cache,'no-store');mode='allow';
    });
    await t.test('HTTP detail uses READ_APPLICATIONS and exact participant binding without identity injection',async()=>{
      const path='/'+pending.id,result=await get(path);assert.equal(result.status,200);assert.equal(result.cache,'no-store');assert.equal(result.body.id,pending.id);
      assert.equal(checked.at(-1).operation,'READ_APPLICATIONS');assert.equal(checked.at(-1).actor.accountId,worker.accountId);
      assert.deepEqual((await get(path,token(publisher.accountId))).body,result.body);
      const foreign=await get(path,token(otherPublisher.accountId)),missing=await get('/'+randomUUID(),token(otherPublisher.accountId));
      assert.equal(foreign.status,404);assert.equal(missing.status,404);assert.equal(foreign.cache,'no-store');assert.deepEqual(foreign.body,missing.body);assert.deepEqual(foreign.body,{code:'OFFER_NOT_FOUND',message:'Offer is unavailable.'});
      const spoof=await fetch(base+path+'?workerId='+worker.accountId,{headers:{Authorization:'Bearer '+token(otherPublisher.accountId),'x-account-id':worker.accountId,'x-role':'ADMIN','x-mfa':'true'}});
      assert.equal(spoof.status,404);assert.deepEqual(await spoof.json(),foreign.body);
      assert.equal((await get('/bad-id')).status,400);
    });
    await t.test('HTTP detail denies missing/expired/wrong-audience sessions and absent read permission',async()=>{
      const path='/'+pending.id;
      assert.equal((await get(path,null)).status,401);assert.equal((await get(path,'invalid')).status,401);
      const now=Math.floor(Date.now()/1000);
      assert.equal((await get(path,token(worker.accountId,{iat:now-300,exp:now-1,auth_time:now-301}))).status,401);
      assert.equal((await get(path,token(worker.accountId,{aud:'admin'}))).status,401);
      mode='deny';assert.equal((await get(path)).status,403);mode='allow';
    });
    await t.test('HTTP detail sanitizes storage and authority dependency failures without false 404 or fallback',async()=>{
      const path='/'+pending.id;
      storageUnavailable=true;const storage=await get(path);storageUnavailable=false;
      assert.equal(storage.status,503);assert.equal(storage.cache,'no-store');assert.deepEqual(storage.body,{code:'MARKETPLACE_UNAVAILABLE',message:'Offer lookup is unavailable.'});
      for(const failure of ['unavailable','provider-error']){
        mode=failure;const authority=await get(path);assert.equal(authority.status,503);assert.equal(authority.cache,'no-store');assert.equal(authority.body.code,'AUTH_UNAVAILABLE');assert.equal(JSON.stringify(authority.body).includes('PRIVATE'),false);
      }mode='allow';
      assert.equal((await get(path)).status,200);
    });
  }finally{if(app)await app.close();await pool.end();try{await admin.query('DROP SCHEMA '+schema+' CASCADE');}finally{await admin.end();}}
});
