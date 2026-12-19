// Disposable network-isolated PostgreSQL. No shared DB, credentials or activation.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {execFileSync,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
test('local LOGIN templates: actual migrations, idempotency and effective privilege denial',async t=>{
 const name='gigzlk-local-role-packet-'+process.pid;
 const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const sql=(db,text,user='postgres',vars=[])=>{const r=spawnSync('docker',['exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-U',user,'-d',db,'-At',...vars.flatMap(([k,v])=>['-v',k+'='+v])],{input:text,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr);return r.stdout.trim()};
 const schema='mailpit_'+'a'.repeat(32),databases=['gigzlk_chat','gigzlk_auth_local','gigzlk_notification_test','gigzlk_bff_local'];
 const file=p=>fs.readFileSync(path.join(root,p),'utf8');
 const packet=file('infrastructure/postgres/local-e2e-login-roles.sql');
 const kinds=['chat_runtime','chat_relay','chat_moderator','auth_runtime','auth_revoker','notification_api','notification_worker','bff_preauth'];
 const db=k=>k.startsWith('chat_')?databases[0]:k.startsWith('auth_')?databases[1]:k.startsWith('notification_')?databases[2]:databases[3];
 const ns=k=>k.startsWith('notification_')?schema:k==='bff_preauth'?'bff_phase3':'public';
 const provision=k=>sql(db(k),packet,'postgres',[['local_only','YES_ISOLATED_CLUSTER'],['kind',k],['schema_name',ns(k)]]);
 try{
  docker('run','-d','--rm','--network','none','--tmpfs','/var/lib/postgresql/data','--name',name,'-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17-bookworm');
  let ready=false;for(let i=0;i<60;i++){try{sql('postgres','SELECT 1');ready=true;break}catch{await new Promise(r=>setTimeout(r,500))}}assert.ok(ready);
  for(const d of databases)sql('postgres',`CREATE DATABASE ${d}`);
  for(const d of ['postgres','template0','template1',...databases])sql('postgres',`REVOKE CONNECT,TEMP ON DATABASE ${d} FROM PUBLIC`);
  for(const d of databases)sql(d,'REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  sql(databases[2],`CREATE SCHEMA ${schema}; REVOKE USAGE ON SCHEMA public FROM PUBLIC`);
  sql(databases[3],'CREATE SCHEMA bff_phase3; REVOKE USAGE ON SCHEMA public FROM PUBLIC');
  for(const service of ['auth','notification']){
   const d=service==='auth'?databases[1]:databases[2],search=service==='notification'?`SET search_path=${schema};\n`:'';
   for(const dir of fs.readdirSync(path.join(root,'services',service,'prisma/migrations')).sort()){
    const p=`services/${service}/prisma/migrations/${dir}/migration.sql`;if(fs.existsSync(path.join(root,p)))sql(d,search+file(p));
   }
  }
  for(const m of ['001_chat.sql','002_read_and_moderation.sql','003_redaction_handoff.sql'])sql(databases[0],file('services/chat/migrations/'+m));
  sql(databases[0],file('infrastructure/postgres/chat-runtime-roles.sql'));
  sql(databases[3],'SET search_path=bff_phase3;\n'+file('apps/marketplace/server/auth/postgres-preauth-context.sql'));
  await t.test('all eight LOGIN templates provision twice without altering credentials or gates',()=>{
   for(const k of kinds){provision(k);provision(k);assert.equal(sql(db(k),'SELECT current_user','local_e2e_'+k),'local_e2e_'+k)}
   assert.equal(sql(databases[1],`SELECT enabled FROM "AuthPhase3Control"`),'f');
   assert.equal(sql(databases[3],'SELECT enabled FROM bff_phase3.bff_preauth_control'),'f');
  });
  await t.test('all identities deny DDL, escalation, database creation and cross-database access',()=>{
   for(const k of kinds){const r='local_e2e_'+k;for(const q of ['CREATE TABLE forbidden(id int)','CREATE ROLE forbidden','CREATE DATABASE forbidden','SET ROLE postgres'])assert.throws(()=>sql(db(k),q,r));for(const d of databases.filter(d=>d!==db(k)))assert.equal(sql(db(k),`SELECT has_database_privilege(current_user,'${d}','CONNECT')`,r),'f');}
  });
  await t.test('Auth runtime cannot provision/revoke grants; revoker cannot insert replay',()=>{
   assert.throws(()=>sql(databases[1],`UPDATE "AuthPhase3Control" SET enabled=true`,'local_e2e_auth_runtime'));
   assert.throws(()=>sql(databases[1],`UPDATE "AuthPhase3PayloadGrant" SET "revokedAt"=now()`,'local_e2e_auth_runtime'));
   assert.throws(()=>sql(databases[1],`INSERT INTO "AuthPhase3ProofReplay" VALUES('x',repeat('a',32),gen_random_uuid(),now())`,'local_e2e_auth_revoker'));
   sql(databases[1],`BEGIN; SELECT id FROM "AuthAdmissionControl" FOR UPDATE; SELECT id FROM "AuthPhase3Control" FOR UPDATE; ROLLBACK;`,'local_e2e_auth_runtime');
  });
  await t.test('BFF locks work; confirmation-only update and immutable CSRF prohibit rebinding',()=>{
   sql(databases[3],'BEGIN; SELECT id FROM bff_preauth_control FOR UPDATE; SELECT digest FROM bff_preauth_csrf FOR UPDATE; ROLLBACK;','local_e2e_bff_preauth');
   assert.throws(()=>sql(databases[3],"UPDATE bff_preauth_context SET epoch=repeat('A',43)",'local_e2e_bff_preauth'));
   assert.throws(()=>sql(databases[3],'TRUNCATE bff_preauth_context','local_e2e_bff_preauth'));
  });
  await t.test('Notification API cannot claim; worker cannot issue new notifications or read foreign schema',()=>{
   assert.throws(()=>sql(databases[2],`UPDATE "VerificationNotification" SET attempts=1`,'local_e2e_notification_api'));
   assert.throws(()=>sql(databases[2],`INSERT INTO "VerificationNotification" DEFAULT VALUES`,'local_e2e_notification_worker'));
   sql(databases[2],'CREATE SCHEMA foreign_service; CREATE TABLE foreign_service.secret(id int)');
   for(const k of ['notification_api','notification_worker'])assert.throws(()=>sql(databases[2],'SELECT * FROM foreign_service.secret','local_e2e_'+k));
   sql(databases[2],'REVOKE ALL ON SCHEMA foreign_service FROM PUBLIC');
  });
  await t.test('rerun rejects excess column grants, unsafe memberships and ownership without sanitizing them',()=>{
   sql(databases[1],`GRANT UPDATE("revokedAt") ON "AuthPhase3PayloadGrant" TO local_e2e_auth_runtime`);assert.throws(()=>provision('auth_runtime'));
   sql(databases[1],`REVOKE UPDATE("revokedAt") ON "AuthPhase3PayloadGrant" FROM local_e2e_auth_runtime`);
   sql(databases[1],'CREATE ROLE unsafe_group; GRANT unsafe_group TO local_e2e_auth_runtime');assert.throws(()=>provision('auth_runtime'));
   sql(databases[1],'REVOKE unsafe_group FROM local_e2e_auth_runtime');
   sql(databases[1],'GRANT SELECT ON "AuthPhase3Control" TO local_e2e_auth_runtime WITH GRANT OPTION');assert.throws(()=>provision('auth_runtime'));
   sql(databases[1],'REVOKE GRANT OPTION FOR SELECT ON "AuthPhase3Control" FROM local_e2e_auth_runtime');
   sql(databases[1],'CREATE TABLE owned(id int); ALTER TABLE owned OWNER TO local_e2e_auth_runtime');assert.throws(()=>provision('auth_runtime'));
  });
 }finally{docker('rm','-f',name)}
});
