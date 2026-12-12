const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { ForbiddenException, ServiceUnavailableException } = require('@nestjs/common');
const { JobPublication } = require('../dist/marketplace');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { applyMigrations } = require('../dist/migrations');

test('publisher-owned jobs with PostgreSQL and authenticated HTTP', async t => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const admin = new Pool({ connectionString: url.href });
  const schema = 'owned_jobs_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  const owner = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const other = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const jobs = new JobPublication(pool);
  let app;
  try {
    await applyMigrations({ connectionString: url.href });
    await pool.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000 WHERE id=true'); // Owned synthetic fixture budget.
    const publish = principal => jobs.publish(principal, { requestId: randomUUID(), title:'Owned job', description:'Synthetic fixture', budgetMinor:100 });
    const first = await publish(owner), second = await publish(owner), foreign = await publish(other);
    await jobs.close(owner, second.id, 1);
    const expected = [first.id, second.id].sort();
    await t.test('includes own open/closed history with stable bounded pagination', async () => {
      const page1 = await jobs.listOwned(owner,1);
      const page2 = await jobs.listOwned(owner,1,page1.nextCursor);
      assert.deepEqual([...page1.items,...page2.items].map(row=>row.id), expected);
      assert.equal(page2.nextCursor,null);
      assert.deepEqual((await jobs.listOwned(owner)).items.map(row=>row.state).sort(),['CLOSED','OPEN']);
      assert.equal((await jobs.listOwned({...owner,accountId:randomUUID()})).items.length,0);
      assert.deepEqual((await jobs.listOwned(other)).items.map(row=>row.id),[foreign.id]);
    });
    await t.test('validates identity and pagination before querying storage',async()=>{
      let reads=0;const guarded=new JobPublication({query(){reads++;throw new Error('private diagnostic');}});
      await assert.rejects(()=>guarded.listOwned({...owner,audience:'ADMIN'}),e=>e.getStatus()===401);
      for(const limit of [0,101,1.5,NaN])await assert.rejects(()=>guarded.listOwned(owner,limit),e=>e.getStatus()===400);
      for(const cursor of [null,42,[],"' OR true --"] )await assert.rejects(()=>guarded.listOwned(owner,20,cursor),e=>e.getStatus()===400);
      assert.equal(reads,0);
      await assert.rejects(()=>guarded.listOwned(owner),e=>e.getStatus()===503&&e.getResponse().code==='MARKETPLACE_UNAVAILABLE'&&!JSON.stringify(e.getResponse()).includes('private diagnostic'));
    });
    const issuer='urn:test:owned-jobs';const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
    let mode='allow';const admissions=[];
    app=await NestFactory.create(MarketplaceHttpModule.withOptions({pool,issuer,
      keys:{async get(kid){return kid==='owned-test'?publicKey:null;}},
      writeAuthority:{async requireWrite(principal,operation,token){
        admissions.push({principal,operation,token});
        if(mode==='deny')throw new ForbiddenException();
        if(mode==='unavailable')throw new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});
      }},
    }),{logger:false,abortOnError:false});
    await app.listen(0,'127.0.0.1');const base=(await app.getUrl())+'/internal/v1/marketplace/publisher/jobs';
    const token=account=>{
      const now=Math.floor(Date.now()/1000),encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
      const input=encode({alg:'RS256',typ:'at+jwt',kid:'owned-test'})+'.'+encode({iss:issuer,sub:account,sid:randomUUID(),aud:'marketplace',jti:randomUUID().replaceAll('-',''),iat:now,exp:now+300,auth_time:now-1,amr:['pwd']});
      return input+'.'+sign('sha256',Buffer.from(input),privateKey).toString('base64url');
    };
    const access=token(owner.accountId);
    const get=async(query='',credential=access)=>{
      const response=await fetch(base+query,{headers:credential?{Authorization:'Bearer '+credential}:{}});
      return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
    };
    await t.test('uses separate current read authority and never a request-supplied owner',async()=>{
      const result=await get();assert.equal(result.status,200);assert.equal(result.cache,'no-store');
      assert.deepEqual(result.body.items.map(row=>row.id),expected);
      assert.equal(admissions.at(-1).operation,'READ_OWN_JOBS');assert.equal(admissions.at(-1).principal.accountId,owner.accountId);assert.equal(admissions.at(-1).token,access);
      assert.deepEqual((await get('',token(other.accountId))).body.items.map(row=>row.id),[foreign.id]);
      for(const query of ['?publisherId='+other.accountId,'?limit=101','?limit=0','?after=bad','?limit=1&limit=2'])assert.equal((await get(query)).status,400);
    });
    await t.test('fails closed on missing/invalid proof, denied grants and unavailable authority',async()=>{
      assert.equal((await get('',null)).status,401);assert.equal((await get('','invalid')).status,401);
      mode='deny';assert.equal((await get()).status,403);
      mode='unavailable';const result=await get();assert.equal(result.status,503);assert.equal(result.body.code,'AUTH_UNAVAILABLE');assert.equal(result.cache,'no-store');
    });
  }finally{if(app)await app.close();await pool.end();await admin.end();}
});
