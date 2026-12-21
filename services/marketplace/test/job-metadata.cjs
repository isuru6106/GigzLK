const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID, generateKeyPairSync, sign } = require('node:crypto');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { JobPublication } = require('../dist/marketplace');
const { applyMigrations } = require('../dist/migrations');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { validateJobMetadata } = require('../dist/job-metadata');
const catalogue = require('../../../packages/bff/job-catalogues.ts');
// Explicit test-only local policy; never installed by a runtime factory.
const currentMetadataAuthority = async () => {};
const metadata = { category: 'EVENTS', location: 'LK-11', shiftType: 'NIGHT' };
const status = n => e => e.getStatus() === n;
const unavailable = e => e.getStatus() === 503 && e.getResponse().code === 'JOB_FILTER_NOT_AVAILABLE';

test('metadata validation uses the exact v1 catalogue and denies malformed or unavailable authority', () => {
  for (const field of Object.keys(metadata)) {
    for (const entry of catalogue.jobCatalogues[field]) {
      assert.deepEqual(validateJobMetadata(catalogue, { ...metadata, [field]: entry.value }), { ...metadata, [field]: entry.value });
    }
    for (const value of [null, [], '', 'unknown', metadata[field].toLowerCase(), ' '+metadata[field], metadata[field]+',OTHER']) {
      assert.throws(() => validateJobMetadata(catalogue, { ...metadata, [field]: value }), status(400));
    }
  }
  for (const value of [null, [], {}, { ...metadata, internal: true }]) assert.throws(() => validateJobMetadata(catalogue, value), status(400));
  for (const registration of [undefined, {...catalogue, jobCatalogueVersion:'unapproved'}, {...catalogue,isJobCatalogueValue:()=>Promise.resolve(true)}]) {
    assert.throws(() => validateJobMetadata(registration, metadata), unavailable);
  }
});

test('authoritative publisher metadata and exact protected filters persist in PostgreSQL', async t => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const admin = new Pool({connectionString:url.href});
  const schema = 'metadata_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE SCHEMA '+schema);
  url.searchParams.set('options','-c search_path='+schema);
  const pool = new Pool({connectionString:url.href});
  const principal = {accountId:randomUUID(),audience:'MARKETPLACE'}, outsider={...principal,accountId:randomUUID()};
  const jobs = new JobPublication(pool,catalogue);
  let app;
  const ids = result => result.items.map(row=>row.id).sort();
  const ready = (category=true, location=true, shift=true) => pool.query('UPDATE marketplace_job_metadata_control SET category_ready=$1,location_ready=$2,shift_type_ready=$3',[category,location,shift]);
  try {
    await applyMigrations({connectionString:url.href});
    await pool.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000');
    await t.test('empty unfiltered search works while all metadata readiness starts denied', async () => {
      assert.deepEqual(await jobs.list(principal),{items:[],nextCursor:null});
      for (const field of Object.keys(metadata)) await assert.rejects(()=>jobs.list(principal,20,undefined,{[field]:metadata[field]}),unavailable);
      assert.deepEqual((await pool.query('SELECT category_ready,location_ready,shift_type_ready FROM marketplace_job_metadata_control')).rows,[{category_ready:false,location_ready:false,shift_type_ready:false}]);
    });
    const fixtures = [];
    for (const [i, fields] of [metadata,metadata,{...metadata,category:'RETAIL'},{...metadata,location:'LK-21'},{...metadata,shiftType:'DAY'},null].entries()) {
      const job = await jobs.publish(principal,{requestId:randomUUID(),title:'Publisher job '+i,description:'Exact metadata declaration',budgetMinor:1000+i});
      fixtures.push(job);
      if (fields) await jobs.setMetadata(principal,job.id,1,fields, currentMetadataAuthority);
    }
    const closed = await jobs.publish(principal,{requestId:randomUUID(),title:'Closed metadata',description:'Not eligible',budgetMinor:2000});
    await jobs.setMetadata(principal,closed.id,1,metadata, currentMetadataAuthority);await jobs.close(principal,closed.id,2);
    await t.test('publisher population is explicit and owner/state/revision guarded without enabling reads', async () => {
      const before=(await pool.query('SELECT * FROM marketplace_job WHERE id=$1',[fixtures[0].id])).rows[0];
      assert.equal(before.metadata_version,catalogue.jobCatalogueVersion);assert.equal(before.revision,2);
      await assert.rejects(()=>jobs.setMetadata(outsider,fixtures[0].id,2,{...metadata,category:'RETAIL'}, currentMetadataAuthority),status(409));
      await assert.rejects(()=>jobs.setMetadata(principal,fixtures[0].id,1,metadata, currentMetadataAuthority),status(409));
      await assert.rejects(()=>jobs.setMetadata(principal,closed.id,3,metadata, currentMetadataAuthority),status(409));
      assert.deepEqual((await pool.query('SELECT * FROM marketplace_job WHERE id=$1',[fixtures[0].id])).rows[0],before);
      await assert.rejects(()=>jobs.list(principal,20,undefined,{category:'EVENTS'}),unavailable);
      assert.equal((await jobs.list(principal,100)).items.length,6);
      const legacy=(await pool.query('SELECT metadata_version,category,location,shift_type FROM marketplace_job WHERE id=$1',[fixtures[5].id])).rows[0];
      assert.deepEqual(legacy,{metadata_version:null,category:null,location:null,shift_type:null});
    });
    await t.test('schema vocabularies exactly match all v1 IDs and reject invalid/partial/unknown-version persistence', async () => {
      for(const field of Object.keys(metadata)) for(const entry of catalogue.jobCatalogues[field]){
        const values={...metadata,[field]:entry.value};
        await pool.query('UPDATE marketplace_job SET category=$2,location=$3,shift_type=$4 WHERE id=$1',[fixtures[0].id,values.category,values.location,values.shiftType]);
      }
      for(const query of ["category='unknown'","category='events'","location='Colombo'","shift_type='OVERNIGHT'","metadata_version='UNAPPROVED'","category=NULL","metadata_version=NULL"]) {
        await assert.rejects(()=>pool.query('UPDATE marketplace_job SET '+query+' WHERE id=$1',[fixtures[0].id]),e=>e.code==='23514');
      }
      await pool.query('UPDATE marketplace_job SET category=$2,location=$3,shift_type=$4 WHERE id=$1',[fixtures[0].id,...Object.values(metadata)]);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname=$1 AND indexname IN('marketplace_job_category_open','marketplace_job_location_open','marketplace_job_shift_open','marketplace_job_metadata_open')",[schema])).rows[0].n,4);
    });
    await ready();
    await t.test('single selectors, exact equality and AND combinations exclude unknown and closed rows', async () => {
      const expected={category:[0,1,3,4],location:[0,1,2,4],shiftType:[0,1,2,3]};
      for(const field of Object.keys(metadata))assert.deepEqual(ids(await jobs.list(principal,100,undefined,{[field]:metadata[field]})),expected[field].map(i=>fixtures[i].id).sort());
      assert.deepEqual(ids(await jobs.list(principal,100,undefined,metadata)),fixtures.slice(0,2).map(f=>f.id).sort());
      assert.deepEqual(await jobs.list(principal,20,undefined,{...metadata,category:'HOSPITALITY'}),{items:[],nextCursor:null});
      assert.deepEqual(await jobs.list(principal,20,undefined,{category:'RETAIL',location:'LK-21'}),{items:[],nextCursor:null});
      assert.equal((await jobs.list(principal,100)).items.length,6);
      assert.deepEqual(ids(await jobs.list(principal,100,undefined,{...metadata,q:'job',minBudgetMinor:1001,maxBudgetMinor:1001})),[fixtures[1].id]);
    });
    await t.test('all six orderings retain seek pagination and tie-breaking under combined filters', async () => {
      await pool.query("UPDATE marketplace_job SET published_at='2026-12-18T00:00:00Z' WHERE id=ANY($1::uuid[])",[fixtures.map(f=>f.id)]);
      for(const sort of ['id_asc','id_desc','pay_asc','pay_desc','newest','oldest']){
        const full=(await jobs.list(principal,100,undefined,{...metadata,sort})).items;
        let after;const pages=[];
        do{const page=await jobs.list(principal,1,after,{...metadata,sort});pages.push(...page.items);after=page.nextCursor;}while(after);
        assert.deepEqual(pages.map(j=>j.id),full.map(j=>j.id));assert.equal(new Set(pages.map(j=>j.id)).size,2);
      }
    });
    await t.test('unsupported and invalid inputs reject; unavailable fields never silently broaden combined queries', async () => {
      for(const filters of [{category:'events'},{location:'Colombo'},{shiftType:'night'},{category:['EVENTS']},{category:null},{category:'EVENTS',distance:1}])await assert.rejects(()=>jobs.list(principal,20,undefined,filters),status(400));
      await ready(true,false,true);
      assert.equal((await jobs.list(principal,100,undefined,{category:'EVENTS'})).items.length,4);
      await assert.rejects(()=>jobs.list(principal,20,undefined,metadata),unavailable);
      await assert.rejects(()=>new JobPublication(pool).list(principal,20,undefined,{category:'EVENTS'}),unavailable);
      await ready();
      await assert.rejects(()=>jobs.list({accountId:principal.accountId,audience:'ADMIN'},20,undefined,metadata),status(401));
    });
    await t.test('disabling readiness while the real SELECT waits withholds its result', async () => {
      const blocker=await pool.connect();await blocker.query('BEGIN');await blocker.query('LOCK TABLE marketplace_job IN ACCESS EXCLUSIVE MODE');
      let checked;const waiting=new Promise(resolve=>{checked=resolve;});
      const tracked={async query(sql,values){if(sql.includes('FROM marketplace_job\n'))checked();return pool.query(sql,values);}};
      const result=new JobPublication(tracked,catalogue).list(principal,20,undefined,metadata);
      // Attach rejection immediately; the original query is never replaced/retried.
      const observed=result.then(()=>assert.fail('Disclosure after denial'),e=>assert.ok(unavailable(e)));
      try{await Promise.race([waiting,new Promise((_,reject)=>setTimeout(()=>reject(Error('SELECT wait timeout')),5000))]);await ready(false,false,false);}finally{await blocker.query('ROLLBACK');blocker.release();}
      await observed;await ready();
    });
    await t.test('query filters are immutable across readiness waits and missing population schema stays unavailable', async () => {
      const filters={category:'EVENTS',location:'LK-11'};
      const tracked={async query(sql,values){if(sql.includes('marketplace_job_metadata_control')){delete filters.category;delete filters.location;}return pool.query(sql,values);}};
      const found=await new JobPublication(tracked,catalogue).list(principal,100,undefined,filters);
      assert.deepEqual(ids(found),[fixtures[0].id,fixtures[1].id,fixtures[4].id].sort());
      await pool.query('ALTER TABLE marketplace_job_metadata_control RENAME TO metadata_control_unavailable');
      try { await assert.rejects(()=>jobs.list(principal,20,undefined,metadata),unavailable);assert.equal((await jobs.list(principal,100)).items.length,6); }
      finally { await pool.query('ALTER TABLE metadata_control_unavailable RENAME TO marketplace_job_metadata_control'); }
    });
    await t.test('restricted LOGIN can populate and query metadata but cannot enable readiness', async () => {
      const role='metadata_'+randomUUID().replaceAll('-',''),password=randomUUID();
      await admin.query('CREATE ROLE '+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '"+password+"'");
      await pool.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
      await pool.query('GRANT SELECT ON marketplace_job,marketplace_job_metadata_control TO '+role);
      await pool.query('GRANT UPDATE(metadata_version,category,location,shift_type,revision) ON marketplace_job TO '+role);
      const restrictedUrl=new URL(url.href);restrictedUrl.username=role;restrictedUrl.password=password;
      const restricted=new Pool({connectionString:restrictedUrl.href});
      try {
        assert.equal((await restricted.query('SELECT current_user=session_user AS direct')).rows[0].direct,true);
        const writer=new JobPublication(restricted,catalogue);
        const updated=await writer.setMetadata(principal,fixtures[3].id,2,{...metadata,location:'LK-21'}, currentMetadataAuthority);
        assert.equal(updated.revision,3);
        await assert.rejects(()=>writer.setMetadata(outsider,fixtures[3].id,3,metadata, currentMetadataAuthority),status(409));
        assert.equal((await writer.list(principal,100,undefined,{location:'LK-21'})).items.length,1);
        await assert.rejects(()=>restricted.query('UPDATE marketplace_job_metadata_control SET category_ready=true'),e=>e.code==='42501');
        await assert.rejects(()=>restricted.query('ALTER TABLE marketplace_job ADD COLUMN forbidden text'),e=>e.code==='42501');
      } finally {await restricted.end();}
    });
    await t.test('competing owner updates yield one revision winner and no partial metadata', async () => {
      const attempts=await Promise.allSettled([jobs.setMetadata(principal,fixtures[2].id,2,metadata, currentMetadataAuthority),jobs.setMetadata(principal,fixtures[2].id,2,{...metadata,category:'RETAIL'}, currentMetadataAuthority)]);
      assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(attempts.find(r=>r.status==='rejected').reason.getStatus(),409);
      assert.equal((await pool.query('SELECT revision FROM marketplace_job WHERE id=$1',[fixtures[2].id])).rows[0].revision,3);
    });
    await t.test('metadata persistence denies missing current authority before database work', async () => {
      const denied=new JobPublication({connect(){assert.fail('Missing authority must not acquire a client');}},catalogue);
      await assert.rejects(()=>denied.setMetadata(principal,fixtures[0].id,2,metadata),e=>e.getStatus()===503&&e.getResponse().code==='AUTH_UNAVAILABLE');
    });
    for (const kind of ['action','session']) await t.test(kind+' revocation during an observed PostgreSQL metadata row wait rolls back unchanged state', async () => {
      const before=(await pool.query('SELECT * FROM marketplace_job WHERE id=$1',[fixtures[0].id])).rows[0];
      const blocker=await pool.connect(),writer=await pool.connect(),statements=[];
      let pending,observed,revoked=false,checks=0;
      const guarded=new JobPublication({async connect(){return{
        query(...args){statements.push(args[0]);return writer.query(...args);},
        release(discard){writer.release(discard);},
      };}},catalogue);
      const authorization=async()=>{checks++;if(revoked)throw kind==='action'
        ?new(require('@nestjs/common').ForbiddenException)({code:'CURRENT_PERMISSION_DENIED'})
        :new(require('@nestjs/common').UnauthorizedException)({code:'SESSION_INVALID'});};
      try {
        await blocker.query('BEGIN');await blocker.query('SELECT id FROM marketplace_job WHERE id=$1 FOR UPDATE',[fixtures[0].id]);
        const pid=(await writer.query('SELECT pg_backend_pid() pid')).rows[0].pid;
        pending=guarded.setMetadata(principal,fixtures[0].id,before.revision,{...metadata,category:'RETAIL'},authorization);
        observed=assert.rejects(pending,e=>e.getStatus()===(kind==='action'?403:401));void observed.catch(()=>{});
        const deadline=Date.now()+1500;
        for(;;){const activity=(await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0];
          if(activity?.wait_event_type==='Lock')break;assert.ok(Date.now()<deadline,'Observe the actual metadata lock wait before revoking');await new Promise(r=>setTimeout(r,10));}
        revoked=true;await blocker.query('ROLLBACK');await observed;
        assert.equal(checks,2);assert.ok(statements.includes('ROLLBACK'));assert.ok(!statements.includes('COMMIT'));
        assert.deepEqual((await pool.query('SELECT * FROM marketplace_job WHERE id=$1',[fixtures[0].id])).rows[0],before);
      } finally {await blocker.query('ROLLBACK');blocker.release();if(pending)await pending.catch(()=>{});else writer.release();}
    });
    await t.test('pre-COMMIT revocation rolls back an already-executed metadata UPDATE', async () => {
      const before=(await pool.query('SELECT * FROM marketplace_job WHERE id=$1',[fixtures[0].id])).rows[0];
      const writer=await pool.connect(),statements=[];let checks=0;
      const guarded=new JobPublication({async connect(){return{
        query(...args){statements.push(args[0]);return writer.query(...args);},release(discard){writer.release(discard);},
      };}},catalogue);
      await assert.rejects(()=>guarded.setMetadata(principal,fixtures[0].id,before.revision,{...metadata,category:'RETAIL'},async()=>{
        if(++checks===3)throw new(require('@nestjs/common').ForbiddenException)({code:'CURRENT_PERMISSION_DENIED'});
      }),status(403));
      assert.equal(checks,3);assert.ok(statements.some(sql=>sql.startsWith('UPDATE marketplace_job SET metadata_version')));
      assert.ok(statements.includes('ROLLBACK'));assert.ok(!statements.includes('COMMIT'));
      assert.deepEqual((await pool.query('SELECT * FROM marketplace_job WHERE id=$1',[fixtures[0].id])).rows[0],before);
    });
    const pair=generateKeyPairSync('rsa',{modulusLength:2048}),issuer='urn:gigzlk:test:metadata',sid=randomUUID();let permit=true;
    app=await NestFactory.create(MarketplaceHttpModule.withOptions({pool,jobCatalogue:catalogue,issuer,keys:{get:async k=>k==='metadata'?pair.publicKey:null},writeAuthority:{async requireWrite(p,action){assert.equal(action,'PUBLISH_JOB');assert.equal(p.accountId,principal.accountId);if(!permit)throw new(require('@nestjs/common').ForbiddenException)();}}}),{logger:false,abortOnError:false});
    await app.listen(0,'127.0.0.1');const base=(await app.getUrl())+'/internal/v1/marketplace/jobs';
    const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),now=Math.floor(Date.now()/1000),input=encode({alg:'RS256',typ:'at+jwt',kid:'metadata'})+'.'+encode({iss:issuer,sub:principal.accountId,sid,aud:'marketplace',jti:randomUUID().replaceAll('-',''),iat:now,exp:now+300,auth_time:now-1,amr:['pwd']});
    const token=input+'.'+sign('sha256',Buffer.from(input),pair.privateKey).toString('base64url');
    const get=async query=>fetch(base+'?'+query,{headers:{authorization:'Bearer '+token}});
    await t.test('native HTTP filters preserve private-field projection and validate duplicate/unsupported selectors', async () => {
      const response=await get(new URLSearchParams(metadata));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
      const result=await response.json();assert.ok(result.items.length>=2);for(const item of result.items)assert.equal(Object.hasOwn(item,'metadata_version'),false);
      for(const query of ['category=unknown','category=EVENTS&category=RETAIL','location=Colombo','shiftType=OVERNIGHT','distance=1','sort=bad'])assert.equal((await get(query)).status,400);
      assert.equal((await fetch(base+'?category=EVENTS')).status,401);
    });
    await t.test('BFF forwards exact metadata to real native PostgreSQL search without private disclosure', async () => {
      const {createServiceBff}=require('../../../packages/bff/http.ts');
      const {createInternalClients}=require('../../../packages/bff/internal-http.ts');
      let current=true;
      const check=()=>{if(!current)throw Error('Current authority denied');};
      const bff=createServiceBff({origin:'https://bff.test',audience:'MARKETPLACE',timeoutMs:5000,assertReady:check,
        clients:createInternalClients({marketplace:{origin:await app.getUrl(),allowDisposableLoopback:true,timeoutMs:2000,maxInFlight:2,failureThreshold:20,cooldownMs:100}}),
        authority:{async resolve(){check();return{contextId:'owned-test',audience:'MARKETPLACE'};},async credentials(){check();return{authorization:'Bearer '+token};},async requireDisclosure(){check();},async csrfToken(){throw Error('No writes');},async requireCsrf(){throw Error('No writes');},async beginMutation(){throw Error('No writes');}}});
      for(const fields of [{},{category:'EVENTS'},{location:'LK-11'},{shiftType:'NIGHT'},metadata,{category:'HOSPITALITY'}]){
        const query=new URLSearchParams({sort:'id_asc',...fields});
        const native=await get(query),expected=await native.json();
        const result=await bff(new Request('https://bff.test/api/v1/jobs?'+query),['jobs']);
        assert.equal(result.status,200);const body=await result.json();assert.deepEqual(body.items.map(j=>j.id),expected.items.map(j=>j.id));
        for(const item of body.items){assert.equal(Object.hasOwn(item,'publisherId'),false);assert.equal(Object.hasOwn(item,'metadata_version'),false);}
      }
      await ready(false,false,false);
      let denied=await bff(new Request('https://bff.test/api/v1/jobs?sort=id_asc&category=EVENTS'),['jobs']);
      assert.equal(denied.status,503);assert.equal((await denied.json()).code,'JOB_FILTER_NOT_AVAILABLE');
      current=false;denied=await bff(new Request('https://bff.test/api/v1/jobs?sort=id_asc&category=EVENTS'),['jobs']);
      assert.equal(denied.status,503);assert.equal((await denied.json()).code,'AUTH_UNAVAILABLE');
      await ready();
    });
    await t.test('native metadata mutation enforces current publisher permission and exact body', async () => {
      const post=body=>fetch(base+'/'+fixtures[5].id+'/metadata',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
      permit=false;assert.equal((await post({expectedRevision:1,...metadata})).status,403);permit=true;
      assert.equal((await post({expectedRevision:1,...metadata,ownerId:principal.accountId})).status,400);
      const stored=await post({expectedRevision:1,...metadata});assert.equal(stored.status,200);assert.deepEqual(await stored.json(),{jobId:fixtures[5].id,revision:2,catalogueVersion:catalogue.jobCatalogueVersion,...metadata});
      assert.equal((await post({expectedRevision:1,...metadata})).status,409);
    });
  } finally {if(app)await app.close();await pool.end();await admin.end();}
});
