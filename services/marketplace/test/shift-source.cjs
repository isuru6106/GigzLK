const assert=require('node:assert/strict'),{test}=require('node:test'),{randomUUID,randomBytes}=require('node:crypto');
const {Pool}=require('pg'),{UnauthorizedException}=require('@nestjs/common');
const {applyMigrations,migrationPlan,checkSchema}=require('../dist/migrations');
const {applyShiftSourceMigrations,shiftMigrationPlan}=require('../dist/shift-migrations');
const {MarketplaceShiftSource,newShiftRevision,validShiftRevision}=require('../dist/shift-source');
test('shift token generation is random, canonical and domain separated, never a numeric revision',()=>{
 const tokens=new Set(Array.from({length:200},()=>newShiftRevision()));assert.equal(tokens.size,200);
 for(const t of tokens){assert.equal(t.length,48);assert.equal(validShiftRevision(t),true);assert.equal(Buffer.from(t.slice(5),'base64url').length,32);}
 for(const bad of [1,'1',null,'gzs1.'+'A'.repeat(42)+'B','gzs1.'+'A'.repeat(43)+'=','gza1.'+'A'.repeat(43),'gzs1.'+'A'.repeat(42)+'+'])assert.equal(validShiftRevision(bad),false);
});
test('shift source is denied without registration and validates input before SQL',async()=>{
 const source=new MarketplaceShiftSource({async connect(){assert.fail('must not reach SQL');}});
 const command={operationId:randomUUID(),shiftId:randomUUID(),jobId:randomUUID(),expectedNativeRevision:0,expectedJobRevision:1};
 await assert.rejects(()=>source.issue('unregistered',command),e=>e.getStatus()===503);
 for(const bad of [{...command,extra:1},{...command,expectedNativeRevision:2147483647},{...command,expectedJobRevision:0},{...command,shiftId:'bad'}])assert.throws(()=>source.issue(null,bad),e=>e.getStatus()===400);
});
test('timed-out admission retains capacity until the underlying owner proof settles',async()=>{
 const pending=[];let admissions=0;
 const source=new MarketplaceShiftSource({async connect(){assert.fail('late proof cannot reach SQL');}},
  {admit(){admissions++;return new Promise(resolve=>pending.push(resolve));},requireCurrent(){assert.fail('invalid/late proof');}},20);
 const input={operationId:randomUUID(),shiftId:randomUUID(),jobId:randomUUID(),expectedNativeRevision:0,expectedJobRevision:1};
 const calls=Array.from({length:4},()=>source.issue(null,input));
 await Promise.all(calls.map(p=>assert.rejects(()=>p,e=>e.getStatus()===503)));
 await assert.rejects(()=>source.issue(null,input),e=>e.getStatus()===503);assert.equal(admissions,4);
 for(const finish of pending.splice(0))finish(null);await new Promise(r=>setImmediate(r));
 const next=source.issue(null,input);pending.pop()(null);await assert.rejects(()=>next,e=>e.getStatus()===503);assert.equal(admissions,5);
});
test('additive, unmounted shift source with real PostgreSQL ownership, history and fences',async t=>{
 const url=new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/gigzlk_marketplace_test');
 const schema='shift_source_'+randomBytes(6).toString('hex'),role='shift_reader_'+randomBytes(6).toString('hex');
 const admin=new Pool({connectionString:url.href});let owner,reader,writer,roleCreated=false,writerCreated=false;
 const epoch=randomUUID(),account=randomUUID(),foreign=randomUUID(),job=randomUUID(),foreignJob=randomUUID(),shift=randomUUID();
 let revoked=false,permissions=['WRITE','READ_CURRENT','READ_HISTORY'],publisher=account,grantEpoch=epoch,denyAfterCleanup=false,loseCommit=false;
 try{
  await admin.query('CREATE SCHEMA '+schema);const scopedUrl=new URL(url);scopedUrl.searchParams.set('options','-c search_path='+schema);
  const config={connectionString:scopedUrl.href,max:4,connectionTimeoutMillis:1000};owner=new Pool(config);
  await applyMigrations(config);
  const before=(await owner.query('SELECT name,checksum FROM marketplace_schema_migration ORDER BY name')).rows;
  await t.test('base migration remains unchanged and shift DDL is explicitly additive/idempotent',async()=>{
   assert.equal(migrationPlan().length,7);assert.equal((await owner.query("SELECT to_regclass('marketplace_shift') n")).rows[0].n,null);
   await applyShiftSourceMigrations(config);await applyShiftSourceMigrations(config);await checkSchema(owner);
   assert.deepEqual((await owner.query('SELECT name,checksum FROM marketplace_schema_migration ORDER BY name')).rows,before);
   assert.equal((await owner.query('SELECT count(*)::int n FROM marketplace_shift_schema_migration')).rows[0].n,1);
   assert.equal(shiftMigrationPlan().length,1);assert.equal((await owner.query('SELECT enabled FROM marketplace_shift_control')).rows[0].enabled,false);
  });
  await owner.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true');
  for(const [id,p]of [[job,account],[foreignJob,foreign]])await owner.query(`INSERT INTO marketplace_job(id,publisher_id,request_id,title,description,budget_minor,original_title,original_description,original_budget_minor) VALUES($1,$2,$3,'Fixture','Synthetic',100,'Fixture','Synthetic',100)`,[id,p,randomUUID()]);
  const authority={async admit(proof,action,input){if(proof!=='registered')throw new UnauthorizedException({code:'SERVICE_AUTH_INVALID'});return{grantId:randomUUID(),grantVersion:1,issuer:'fixture:owner',subject:'fixture:writer',audience:'fixture:marketplace',callerScope:'fixture',accountId:account,publisherAccountId:publisher,ownerEpoch:grantEpoch,expiresAt:Date.now()+30000,permissions};},
   requireCurrent(phase,e){assert.equal(Object.isFrozen(e),true);assert.equal(Object.isFrozen(e.grant.permissions),true);if(revoked)throw Error('fixture independent grant/fence revoked');}};
  const pool={async connect(){const c=await owner.connect();return{async query(...args){const r=await c.query(...args);if(args[0]==='COMMIT'&&loseCommit){loseCommit=false;throw Error('injected lost commit ACK');}return r;},release(destroy){c.release(destroy);if(denyAfterCleanup)revoked=true;}};}};
  const source=new MarketplaceShiftSource(pool,authority),command={operationId:randomUUID(),shiftId:shift,jobId:job,expectedNativeRevision:0,expectedJobRevision:1};let first,second;
  await t.test('disabled control and unregistered callers deny without creating shift records',async()=>{
   await assert.rejects(()=>source.issue('registered',command),e=>e.getStatus()===503);
   await assert.rejects(()=>source.issue('unregistered',command),e=>e.getStatus()===503);
   assert.equal((await owner.query('SELECT count(*)::int n FROM marketplace_shift')).rows[0].n,0);
   // Explicit disposable independent-control fixture only. Normal defaults never change.
   await owner.query('UPDATE marketplace_shift_control SET enabled=true,owner_epoch=$1,retained_operation_limit=30',[epoch]);
  });
  await t.test('owner issue atomically stores exact snapshot/token/original operation; duplicate retains token',async()=>{
   const [a,b]=await Promise.all([source.issue('registered',command),source.issue('registered',command)]);assert.deepEqual(a,b);first=a;
   assert.equal(a.nativeRevision,1);assert.equal(validShiftRevision(a.shiftRevision),true);assert.notEqual(a.shiftRevision,'1');assert.deepEqual(await source.read('registered',a),a);
   assert.equal((await owner.query('SELECT count(*)::int n FROM marketplace_shift_operation')).rows[0].n,1);
   const row=(await owner.query('SELECT * FROM marketplace_shift_version')).rows[0];assert.equal(row.snapshot.publisherAccountId,account);assert.equal(row.snapshot.schemaVersion,'GIGZLK_CREW_SHIFT_OWNER_V1');
   assert.equal(Object.hasOwn(a,'snapshot'),false);assert.equal(Object.hasOwn(a,'publisherAccountId'),false);
  });
  await t.test('action denial is 403; foreign/missing resources are concealed 404; stale provenance is 409',async()=>{
   permissions=['READ_CURRENT'];await assert.rejects(()=>source.issue('registered',{...command,operationId:randomUUID()}),e=>e.getStatus()===403);permissions=['WRITE','READ_CURRENT','READ_HISTORY'];
   await assert.rejects(()=>source.issue('registered',{...command,operationId:randomUUID(),shiftId:randomUUID(),jobId:foreignJob}),e=>e.getStatus()===404);
   publisher=foreign;await assert.rejects(()=>source.read('registered',first),e=>e.getStatus()===404);publisher=account;
   await assert.rejects(()=>source.read('registered',{...first,shiftId:randomUUID()}),e=>e.getStatus()===404);
   for(const changed of [{shiftRevision:newShiftRevision()},{nativeRevision:2},{ownerEpoch:randomUUID()},{jobRevision:2}])await assert.rejects(()=>source.read('registered',{...first,...changed}),e=>e.getStatus()===409);
   await assert.rejects(()=>source.issue('registered',{...command,expectedJobRevision:2}),e=>e.getStatus()===409);
  });
  await t.test('new native version issues a different retained token; old current reference becomes stale',async()=>{
   await owner.query('UPDATE marketplace_job SET revision=2 WHERE id=$1',[job]);
   await assert.rejects(()=>source.read('registered',first),e=>e.getStatus()===409);
   second=await source.issue('registered',{...command,operationId:randomUUID(),expectedJobRevision:2,expectedNativeRevision:1});
   assert.equal(second.nativeRevision,2);assert.notEqual(second.shiftRevision,first.shiftRevision);assert.deepEqual(await source.read('registered',second),second);
   assert.deepEqual(await source.issue('registered',command),first,'history permission recovers original token, never rotates');
   permissions=['WRITE'];await assert.rejects(()=>source.issue('registered',command),e=>e.getStatus()===403);permissions=['WRITE','READ_CURRENT','READ_HISTORY'];
  });
  await t.test('SQL enforces immutable history, canonical token and exact owner snapshot provenance',async()=>{
   const old=(await owner.query('SELECT * FROM marketplace_shift_version WHERE native_revision=2')).rows[0];
   const insert=(token,snapshot,p=account)=>owner.query('INSERT INTO marketplace_shift_version(shift_id,job_id,publisher_id,native_revision,job_revision,owner_epoch,shift_revision_token,snapshot) VALUES($1,$2,$3,3,2,$4,$5,$6)',[shift,job,p,epoch,token,snapshot]);
   const snap={...old.snapshot,nativeRevision:3};
   await assert.rejects(()=>insert('gzs1.'+'A'.repeat(42)+'B',snap),e=>e.code==='23514');
   await assert.rejects(()=>insert(newShiftRevision(),{...snap,extra:true}),e=>e.code==='23514');
   await assert.rejects(()=>insert(newShiftRevision(),{...snap,publisherAccountId:foreign},foreign),e=>e.code==='23514');
   await assert.rejects(()=>insert(second.shiftRevision,snap),e=>e.code==='23505');
   for(const table of ['marketplace_shift','marketplace_shift_version','marketplace_shift_operation'])await assert.rejects(()=>owner.query('DELETE FROM '+table),e=>e.code==='P0001');
   await assert.rejects(()=>owner.query('UPDATE marketplace_shift_current SET native_revision=1'),e=>e.code==='P0001');
  });
  await t.test('revocation during actual Job row-lock wait rolls all new records back',async()=>{
   const blocker=await owner.connect(),fresh={...command,operationId:randomUUID(),shiftId:randomUUID(),expectedJobRevision:2};let pending;
   try{await blocker.query('BEGIN');await blocker.query('SELECT id FROM marketplace_job WHERE id=$1 FOR UPDATE',[job]);const pid=(await blocker.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    pending=source.issue('registered',fresh);void pending.catch(()=>{});let waiting=false;
    for(let i=0;i<20;i++){if((await owner.query('SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',[pid])).rowCount){waiting=true;break;}await new Promise(r=>setTimeout(r,3));}
    assert.equal(waiting,true);revoked=true;await blocker.query('COMMIT');await assert.rejects(()=>pending,e=>e.getStatus()===503);
   }finally{await blocker.query('ROLLBACK');blocker.release();if(pending)await pending.catch(()=>{});revoked=false;}
   assert.equal((await owner.query('SELECT count(*)::int n FROM marketplace_shift WHERE id=$1',[fresh.shiftId])).rows[0].n,0);
  });
  await t.test('lost commit ACK and post-cleanup disclosure withdrawal retain committed token and identity',async()=>{
   for(const mode of ['lost','cleanup']){
    const fresh={...command,operationId:randomUUID(),shiftId:randomUUID(),expectedJobRevision:2};loseCommit=mode==='lost';denyAfterCleanup=mode==='cleanup';
    await assert.rejects(()=>source.issue('registered',fresh),e=>e.getStatus()===503);denyAfterCleanup=false;revoked=false;
    const stored=(await owner.query('SELECT v.shift_revision_token FROM marketplace_shift_operation o JOIN marketplace_shift_version v USING(shift_id,native_revision) WHERE operation_id=$1',[fresh.operationId])).rows[0];assert.ok(stored);
    assert.equal((await source.issue('registered',fresh)).shiftRevision,stored.shift_revision_token);
   }
  });
  await t.test('capacity denial preserves old recovery and independent epoch/fence denial blocks restored references',async()=>{
   await owner.query('UPDATE marketplace_shift_control SET retained_operation_limit=retained_operations');
   await assert.rejects(()=>source.issue('registered',{...command,operationId:randomUUID(),shiftId:randomUUID(),expectedJobRevision:2}),e=>e.getStatus()===503);
   assert.deepEqual(await source.issue('registered',command),first);
   const nextEpoch=randomUUID();await owner.query('UPDATE marketplace_shift_control SET owner_epoch=$1',[nextEpoch]);
   await assert.rejects(()=>source.read('registered',second),e=>e.getStatus()===503);
   grantEpoch=nextEpoch;await assert.rejects(()=>source.read('registered',second),e=>e.getStatus()===503,'new control cannot bless an old row');
   grantEpoch=epoch;await owner.query('UPDATE marketplace_shift_control SET owner_epoch=$1',[epoch]);revoked=true;
   await assert.rejects(()=>source.read('registered',second),e=>e.getStatus()===503);revoked=false;
  });
  await t.test('separate real SELECT-only lookup LOGIN can read but cannot write/lock owner tables',async()=>{
   const password=randomBytes(24).toString('hex');await admin.query("CREATE ROLE "+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");roleCreated=true;
   await owner.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
   await owner.query('GRANT SELECT(id,enabled,owner_epoch) ON marketplace_shift_control TO '+role);
   await owner.query('GRANT SELECT(shift_id,native_revision) ON marketplace_shift_current TO '+role);
   await owner.query('GRANT SELECT(shift_id,job_id,publisher_id,native_revision,job_revision,owner_epoch,shift_revision_token) ON marketplace_shift_version TO '+role);
   await owner.query('GRANT SELECT(id,publisher_id,revision) ON marketplace_job TO '+role);
   const ru=new URL(scopedUrl);ru.username=role;ru.password=password;reader=new Pool({connectionString:ru.href,connectionTimeoutMillis:1000});
   assert.deepEqual(await new MarketplaceShiftSource(reader,authority).read('registered',second),second);
   await assert.rejects(()=>new MarketplaceShiftSource(reader,authority).issue('registered',{...command,operationId:randomUUID()}),e=>e.getStatus()===503);
   for(const sql of ['SELECT snapshot FROM marketplace_shift_version','UPDATE marketplace_shift_control SET enabled=true','DELETE FROM marketplace_shift_version','CREATE TABLE forbidden(id int)','SELECT id FROM marketplace_job FOR SHARE'])await assert.rejects(()=>reader.query(sql),e=>e.code==='42501');
  });
  await t.test('separate writer LOGIN has explicit row-lock privilege, immutable inserts and no provisioning rights',async()=>{
   const wr=role+'_w',password=randomBytes(24).toString('hex');
   await admin.query("CREATE ROLE "+wr+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");writerCreated=true;
   await owner.query('GRANT USAGE ON SCHEMA '+schema+' TO '+wr);
   await owner.query('GRANT SELECT(id,publisher_id,revision,state),UPDATE(revision) ON marketplace_job TO '+wr);
   await owner.query('GRANT SELECT ON marketplace_shift,marketplace_shift_version,marketplace_shift_current,marketplace_shift_operation,marketplace_shift_control TO '+wr);
   await owner.query('GRANT INSERT(id,job_id) ON marketplace_shift TO '+wr);
   await owner.query('GRANT INSERT(shift_id,job_id,publisher_id,native_revision,job_revision,owner_epoch,shift_revision_token,snapshot) ON marketplace_shift_version TO '+wr);
   await owner.query('GRANT INSERT(shift_id,native_revision),UPDATE(native_revision) ON marketplace_shift_current TO '+wr);
   await owner.query('GRANT INSERT(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id,actor_id,publisher_id,shift_id,job_id,expected_native_revision,expected_job_revision,native_revision,owner_epoch,grant_id,grant_version) ON marketplace_shift_operation TO '+wr);
   await owner.query('GRANT UPDATE(retained_operations) ON marketplace_shift_control TO '+wr);
   await owner.query('UPDATE marketplace_shift_control SET retained_operation_limit=retained_operations+5');
   const wu=new URL(scopedUrl);wu.username=wr;wu.password=password;writer=new Pool({connectionString:wu.href,connectionTimeoutMillis:1000});
   const fresh={...command,operationId:randomUUID(),shiftId:randomUUID(),expectedJobRevision:2};
   const issued=await new MarketplaceShiftSource(writer,authority).issue('registered',fresh);assert.equal(validShiftRevision(issued.shiftRevision),true);
   for(const sql of ['UPDATE marketplace_job SET title=title','UPDATE marketplace_shift_control SET enabled=true','DELETE FROM marketplace_shift_operation','CREATE TABLE denied(id int)'])await assert.rejects(()=>writer.query(sql),e=>e.code==='42501');
  });
  await t.test('shift ledger tampering fails safely without modifying the base ledger',async()=>{
   await owner.query("UPDATE marketplace_shift_schema_migration SET checksum=repeat('0',64)");await assert.rejects(()=>applyShiftSourceMigrations(config));
   assert.deepEqual((await owner.query('SELECT name,checksum FROM marketplace_schema_migration ORDER BY name')).rows,before);
  });
 }finally{await reader?.end();await writer?.end();await owner?.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');for(const r of [...(roleCreated?[role]:[]),...(writerCreated?[role+'_w']:[])]){await admin.query('DROP OWNED BY '+r);await admin.query('DROP ROLE '+r);}await admin.end();}
});
