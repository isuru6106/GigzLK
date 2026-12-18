// Disposable PostgreSQL only. No shared volumes, host ports, passwords or runtime grants.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {execFileSync,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
test('Chat restricted database roles and trigger compatibility',async t=>{
 const name='gigzlk-chat-role-review-'+process.pid;
 const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const sql=(text,user='postgres')=>{
  const r=spawnSync('docker',['exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-U',user,'-d','gigzlk_chat','-At'],{input:text,encoding:'utf8'});
  if(r.status!==0)throw Error(r.stderr);return r.stdout.trim();
 };
 const denied=(text,user)=>assert.throws(()=>sql(text,user));
 const room='00000000-0000-4000-8000-000000000001';
 try{
  docker('run','-d','--rm','--tmpfs','/var/lib/postgresql/data','--name',name,'--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=gigzlk_chat','postgres:17-bookworm');
  let ready=false;for(let i=0;i<60;i++){try{docker('exec',name,'pg_isready','-U','postgres','-d','gigzlk_chat');ready=true;break}catch{await new Promise(r=>setTimeout(r,500));}}assert.ok(ready);
  for(const file of ['001_chat.sql','002_read_and_moderation.sql','003_redaction_handoff.sql'])sql(fs.readFileSync(path.join(root,'services/chat/migrations',file),'utf8'));
  sql(fs.readFileSync(path.join(__dirname,'chat-runtime-roles.sql'),'utf8'));
  sql('CREATE ROLE runtime_test LOGIN; GRANT gigzlk_chat_runtime TO runtime_test; CREATE ROLE relay_test LOGIN; GRANT gigzlk_chat_relay TO relay_test; CREATE ROLE moderator_test LOGIN; GRANT gigzlk_chat_moderator TO moderator_test; CREATE SCHEMA foreign_service;CREATE TABLE foreign_service.private(id int);');
  sql('CREATE DATABASE foreign_service_db; REVOKE CONNECT ON DATABASE foreign_service_db FROM PUBLIC;');
  await t.test('runtime opens locks sends and advances receipts on real LOGIN connection',()=>{
   sql(`INSERT INTO chat_conversation VALUES('${room}','synthetic-assignment','worker','publisher'); BEGIN;SELECT id FROM chat_conversation FOR UPDATE;INSERT INTO chat_message(conversation_id,sender_id,request_id,body) VALUES('${room}','worker','00000000-0000-4000-8000-000000000002','synthetic');INSERT INTO chat_read_receipt VALUES('${room}','worker',1) ON CONFLICT(conversation_id,account_id) DO UPDATE SET sequence=GREATEST(chat_read_receipt.sequence,EXCLUDED.sequence);COMMIT;`,'runtime_test');
   assert.equal(sql('SELECT count(*) FROM chat_message','runtime_test'),'1');
  });
  await t.test('separate moderation role atomically enqueues immutable tombstone',()=>{
   sql(`BEGIN;SELECT id FROM chat_conversation FOR UPDATE;INSERT INTO chat_message_deletion(conversation_id,sequence,service_id,actor_id,request_id,reason) VALUES('${room}',1,'fixture','worker','00000000-0000-4000-8000-000000000003','POLICY');COMMIT;`,'moderator_test');
   assert.equal(sql('SELECT count(*) FROM chat_redaction_handoff','runtime_test'),'1');
   denied('INSERT INTO chat_message_deletion SELECT * FROM chat_message_deletion','runtime_test');
  });
  await t.test('relay locks and settles once with column-limited UPDATE',()=>{
   sql('BEGIN;SELECT conversation_id,sequence FROM chat_redaction_handoff WHERE published_at IS NULL FOR UPDATE SKIP LOCKED;UPDATE chat_redaction_handoff SET published_at=clock_timestamp();COMMIT;','relay_test');
   denied('UPDATE chat_redaction_handoff SET published_at=clock_timestamp()','relay_test');
   denied('UPDATE chat_redaction_handoff SET sequence=2','relay_test');
   denied('INSERT INTO chat_message SELECT * FROM chat_message','relay_test');
  });
  await t.test('runtime cannot rebind rows destroy evidence or execute DDL',()=>{
   for(const q of [`UPDATE chat_conversation SET id='00000000-0000-4000-8000-000000000099'`,`UPDATE chat_conversation SET worker_id='foreign'`,'DELETE FROM chat_message','TRUNCATE chat_message','UPDATE chat_message SET body=\'changed\'','CREATE TEMP TABLE forbidden(id int)','CREATE TABLE forbidden(id int)','CREATE SCHEMA forbidden','SELECT * FROM foreign_service.private'])denied(q,'runtime_test');
   denied('DELETE FROM chat_redaction_handoff','relay_test');
   assert.equal(sql('SELECT count(*) FROM chat_message','runtime_test'),'1');
  });
  await t.test('no cross-service database connection or role escalation',()=>{
   for(const user of ['runtime_test','relay_test','moderator_test']){
    const r=spawnSync('docker',['exec',name,'psql','-X','-U',user,'-d','foreign_service_db','-c','SELECT 1'],{encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/permission denied for database/);
   }
   denied('SET ROLE gigzlk_chat_moderator','runtime_test');denied('SET ROLE gigzlk_chat_runtime','relay_test');
  });
  await t.test('groups and fixture LOGIN identities have no administrative or owner authority',()=>{
   assert.equal(sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('gigzlk_chat_runtime','gigzlk_chat_relay','gigzlk_chat_moderator','runtime_test','relay_test','moderator_test') AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)"),'0');
   assert.equal(sql("SELECT count(*) FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner WHERE r.rolname IN ('runtime_test','relay_test','moderator_test','gigzlk_chat_runtime','gigzlk_chat_relay','gigzlk_chat_moderator')"),'0');
   denied('SET ROLE postgres','runtime_test');denied('CREATE ROLE forbidden','relay_test');
  });
 }finally{docker('rm','-f',name);}
});
