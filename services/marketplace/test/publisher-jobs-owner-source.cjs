const assert=require('node:assert/strict'),{test}=require('node:test'),{randomBytes,randomUUID}=require('node:crypto');
const {Pool}=require('pg'),{PublisherJobsOwnerSource}=require('../dist/publisher-jobs-owner-source');
const {applyMigrations}=require('../dist/migrations');
test('Publisher owner source: restricted LOGIN, concealed foreign IDs and post-wait revocation',async t=>{
 const url=new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/gigzlk_marketplace_test');
 const schema='publisher_owner_'+randomBytes(6).toString('hex'),role='publisher_lookup_'+randomBytes(6).toString('hex'),password=randomBytes(24).toString('hex');
 const owner=new Pool({connectionString:url.href});let scoped,runtime,created=false;
 try{
  await owner.query('CREATE SCHEMA '+schema);const scopedUrl=new URL(url);scopedUrl.searchParams.set('options','-c search_path='+schema);
  await applyMigrations({connectionString:scopedUrl.href});scoped=new Pool({connectionString:scopedUrl.href});
  await scoped.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true');
  const account=randomUUID(),foreign=randomUUID(),job=randomUUID(),other=randomUUID();
  for(const [id,publisher]of [[job,account],[other,foreign]])await scoped.query(`INSERT INTO marketplace_job(id,publisher_id,request_id,title,description,budget_minor,original_title,original_description,original_budget_minor) VALUES($1,$2,$3,'Fixture','Synthetic',100,'Fixture','Synthetic',100)`,[id,publisher,randomUUID()]);
  await owner.query("CREATE ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");created=true;
  await scoped.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);await scoped.query('GRANT SELECT(id,publisher_id) ON marketplace_job TO '+role);
  const runtimeUrl=new URL(scopedUrl);runtimeUrl.username=role;runtimeUrl.password=password;
  runtime=new Pool({connectionString:runtimeUrl.href,max:2,connectionTimeoutMillis:1000,statement_timeout:1000});
  let revoked=false;const evidence={accountId:account,sessionId:randomUUID(),invocationId:randomUUID(),jobIds:[job]};
  const source=new PublisherJobsOwnerSource(runtime,{requireCurrent(e){assert.equal(e.accountId,account);if(revoked)throw Error('fixture grant revoked');}});
  await t.test('owned and empty scopes require current independent authority',async()=>{
   assert.deepEqual(await source.read(evidence,new AbortController().signal),[{jobId:job,publisherAccountId:account}]);
   assert.deepEqual(await source.read({...evidence,jobIds:[]},new AbortController().signal),[]);
   await assert.rejects(()=>new PublisherJobsOwnerSource(runtime).read(evidence,new AbortController().signal),e=>e.getStatus()===503);
  });
  await t.test('cross-account and missing IDs share concealed 404',async()=>{for(const id of [other,randomUUID()])await assert.rejects(()=>source.read({...evidence,jobIds:[id]},new AbortController().signal),e=>e.getStatus()===404&&e.getResponse().code==='NOT_FOUND');});
  await t.test('revocation during actual PostgreSQL table-lock wait withholds owners',async()=>{
   const blocker=await scoped.connect();let result;
   try{await blocker.query('BEGIN');await blocker.query('LOCK TABLE marketplace_job IN ACCESS EXCLUSIVE MODE');const pid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    result=source.read(evidence,new AbortController().signal);void result.catch(()=>{});let waiting=false;
    for(let i=0;i<60;i++){if((await owner.query("SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%publisher_owner_read%'",[pid])).rowCount){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}
    assert.equal(waiting,true);revoked=true;await blocker.query('COMMIT');await assert.rejects(()=>result,e=>e.getStatus()===503);
   }finally{await blocker.query('ROLLBACK');blocker.release();if(result)await result.catch(()=>{});revoked=false;}
  });
  await t.test('runtime has only exact owner columns; missing privileges sanitize 503',async()=>{
   for(const sql of ['SELECT description FROM marketplace_job','UPDATE marketplace_job SET title=title','DELETE FROM marketplace_job','CREATE TABLE denied(id int)'])await assert.rejects(()=>runtime.query(sql),e=>e.code==='42501');
   await scoped.query('REVOKE SELECT(id,publisher_id) ON marketplace_job FROM '+role);
   await assert.rejects(()=>source.read(evidence,new AbortController().signal),e=>e.getStatus()===503&&e.getResponse().code==='MARKETPLACE_UNAVAILABLE');
  });
 }finally{await runtime?.end();await scoped?.end();await owner.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');if(created){await owner.query('DROP OWNED BY '+role);await owner.query('DROP ROLE '+role);}await owner.end();}
});
