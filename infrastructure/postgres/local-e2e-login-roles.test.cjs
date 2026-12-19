// Disposable network-isolated PostgreSQL. No shared DB, credentials or activation.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {execFileSync,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
test('local LOGIN templates: actual migrations, idempotency and effective privilege denial',async t=>{
 const name='gigzlk-local-role-packet-'+process.pid;
 const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const sql=(db,text,user='postgres',vars=[])=>{const r=spawnSync('docker',['exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-U',user,'-d',db,'-At',...vars.flatMap(([k,v])=>['-v',k+'='+v])],{input:text,encoding:'utf8'});if(r.status!==0)throw Object.assign(Error(r.stderr),{code:r.stderr.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1]});return r.stdout.trim()};
 const schema='mailpit_'+'a'.repeat(32),databases=['gigzlk_chat','gigzlk_auth_local','gigzlk_notification_test','gigzlk_bff_local'];
 const file=p=>fs.readFileSync(path.join(root,p),'utf8');
 const packet=file('infrastructure/postgres/local-e2e-login-roles.sql');
 const kinds=['chat_runtime','chat_relay','chat_moderator','auth_runtime','auth_revoker','notification_api','notification_worker','bff_preauth','bff_runtime'];
 const db=k=>k.startsWith('chat_')?databases[0]:k.startsWith('auth_')?databases[1]:k.startsWith('notification_')?databases[2]:databases[3];
 const ns=k=>k.startsWith('notification_')?schema:k.startsWith('bff_')?'bff_phase3':'public';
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
  sql(databases[3],'SET search_path=bff_phase3;'+file('apps/marketplace/server/auth/local-custody.sql'));
  await t.test('all nine LOGIN templates provision twice without altering credentials or gates',()=>{
   for(const k of kinds){provision(k);provision(k);assert.equal(sql(db(k),'SELECT current_user','local_e2e_'+k),'local_e2e_'+k)}
   assert.equal(sql(databases[1],`SELECT enabled FROM "AuthPhase3Control"`),'f');
   assert.equal(sql(databases[3],'SELECT enabled FROM bff_phase3.bff_preauth_control'),'f');
  });
  await t.test('all identities deny DDL, escalation, database creation and cross-database access',()=>{
   for(const k of kinds){const r='local_e2e_'+k;for(const q of ['CREATE TABLE forbidden(id int)','CREATE ROLE forbidden','CREATE DATABASE forbidden','SET ROLE postgres'])assert.throws(()=>sql(db(k),q,r),error=>error.code==='42501');for(const d of databases.filter(d=>d!==db(k)))assert.equal(sql(db(k),`SELECT has_database_privilege(current_user,'${d}','CONNECT')`,r),'f');}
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
  await t.test('Auth runtime performs valid register, verify, admission, session, rate/queue/issue and atomic reset writes',()=>{
   const r='local_e2e_auth_runtime',d=databases[1];
   // Owner-only enablement belongs to this disposable fixture, never the packet.
   sql(d,`INSERT INTO "AuthAdmissionControl"(id,epoch,enabled,"activeHour","closedThroughHour","updatedAt") VALUES('admission','10000000-0000-4000-8000-000000000010',true,floor(extract(epoch from clock_timestamp())/3600)::bigint,floor(extract(epoch from clock_timestamp())/3600)::bigint-1,now()) ON CONFLICT(id) DO UPDATE SET enabled=true,"activeHour"=EXCLUDED."activeHour","closedThroughHour"=EXCLUDED."closedThroughHour","updatedAt"=now()`);
   try {
   sql(d,`
    BEGIN;
    SELECT id FROM "AuthAdmissionControl" FOR UPDATE;
    INSERT INTO "Account"(id,email,"emailNormalized","passwordHash","createdAt","updatedAt") VALUES('10000000-0000-4000-8000-000000000001','writer@example.test','writer@example.test','synthetic SQL fixture, not a credential',now(),now());
    INSERT INTO "EmailVerificationToken"(id,"accountId","emailNormalized","tokenHash","expiresAt","createdAt") VALUES('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','writer@example.test',repeat('a',64),now()+interval '30 minutes',now());
    UPDATE "Account" SET status='ACTIVE',"emailVerifiedAt"=now(),"updatedAt"=now() WHERE id='10000000-0000-4000-8000-000000000001';
    UPDATE "EmailVerificationToken" SET "consumedAt"=now() WHERE id='10000000-0000-4000-8000-000000000002';
    INSERT INTO "ServiceAssertionReplay"(issuer,jti,"expiresAt") VALUES('writer-fixture',repeat('b',32),now()+interval '30 seconds');
    INSERT INTO "AuthAdmissionNamespace"(id,epoch,hour,"openedAt") SELECT '10000000-0000-4000-8000-000000000003',epoch,"activeHour",now() FROM "AuthAdmissionControl";
    INSERT INTO "AuthAdmissionCallerQuota"("callerIssuer",tokens,"refilledAt") VALUES('writer-fixture',4,now());
    UPDATE "AuthAdmissionCallerQuota" SET tokens=3,"refilledAt"=now() WHERE "callerIssuer"='writer-fixture';
    INSERT INTO "AuthAdmissionReservation"(id,"namespaceId","attemptComponent","callerIssuer",audience,operation,"contextBinding","authorizationHash",state,"createdAt","authorizationExpiresAt","issuanceExpiresAt","recoveryExpiresAt","reconciliationPending") VALUES('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000005','writer-fixture','MARKETPLACE','/internal/v1/auth/login','fixture-context',repeat('c',64),'RESERVED',now(),now()+interval '5 minutes',now()+interval '5 minutes',now()+interval '24 hours',true);
    INSERT INTO "AuthLoginAttempt"(id,"reservationId","callerIssuer",audience,"contextBinding",state,"admittedAt","issuanceExpiresAt","recoveryExpiresAt","verificationClaimHash","verificationClaimedAt") VALUES('10000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000004','writer-fixture','MARKETPLACE','fixture-context','ADMITTED',now(),now()+interval '5 minutes',now()+interval '24 hours',repeat('d',64),now());
    UPDATE "AuthAdmissionReservation" SET state='CONSUMED',"consumedAt"=now() WHERE id='10000000-0000-4000-8000-000000000004';
    UPDATE "AuthLoginAttempt" SET "verificationStartedAt"=now() WHERE id='10000000-0000-4000-8000-000000000006';
    INSERT INTO "AuthSession"(id,"accountId",audience,"loginAttemptId","authenticatedAt","createdAt","expiresAt") VALUES('10000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','MARKETPLACE','10000000-0000-4000-8000-000000000006',now(),now(),now()+interval '7 days');
    UPDATE "AuthLoginAttempt" SET state='COMMITTED' WHERE id='10000000-0000-4000-8000-000000000006';
    INSERT INTO "PasswordResetRateAttempt"("callerIssuer","operationId","keyId","emailDigest","ipDigest",decision,"createdAt") VALUES('writer-fixture','10000000-0000-4000-8000-000000000008','fixture',repeat('e',64),repeat('f',64),'ISSUE_ALLOWED',now());
    INSERT INTO "PasswordResetRequest"("callerIssuer","operationId","keyId","requestDigest","encryptedEmail",state,"createdAt","updatedAt") VALUES('writer-fixture','10000000-0000-4000-8000-000000000008','fixture',repeat('a',64),'synthetic SQL fixture only','PENDING',now(),now());
    UPDATE "PasswordResetRequest" SET state='PROCESSING',"updatedAt"=now() WHERE "callerIssuer"='writer-fixture';
    INSERT INTO "AuthPhase3ResetIssue"("callerIssuer","operationId","accountId","grantId","grantVersion","workerIssuer","restoreEpoch") SELECT 'writer-fixture','10000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','fixture-grant',1,'worker-fixture',epoch FROM "AuthAdmissionControl";
    INSERT INTO "PasswordResetProof"(id,"accountId","callerIssuer","emailNormalized","digestVersion",digest,"issuedCredentialVersion","issuedMarketplaceGeneration","createdAt","expiresAt") VALUES('10000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','writer-fixture','writer@example.test','gpr1-sha256-v1',repeat('b',64),1,1,now(),now()+interval '30 minutes');
    COMMIT;
    BEGIN;
    SELECT id FROM "Account" FOR UPDATE; SELECT id FROM "AuthSession" FOR UPDATE; SELECT id FROM "PasswordResetProof" FOR UPDATE;
    UPDATE "PasswordResetProof" SET "consumedAt"=now() WHERE id='10000000-0000-4000-8000-000000000009';
    UPDATE "Account" SET "passwordHash"='new synthetic SQL fixture',"credentialVersion"="credentialVersion"+1,"marketplaceAuthGeneration"="marketplaceAuthGeneration"+1,"updatedAt"=now() WHERE id='10000000-0000-4000-8000-000000000001';
    UPDATE "AuthSession" SET "revokedAt"=now() WHERE "accountId"='10000000-0000-4000-8000-000000000001';
    UPDATE "PasswordResetRequest" SET state='DONE',"updatedAt"=now() WHERE "callerIssuer"='writer-fixture';
    COMMIT;`,r);
   assert.equal(sql(d,`SELECT "credentialVersion"||'|'||"marketplaceAuthGeneration" FROM "Account" WHERE id='10000000-0000-4000-8000-000000000001'`,r),'2|2');
   assert.equal(sql(d,`SELECT "revokedAt" IS NOT NULL FROM "AuthSession" WHERE id='10000000-0000-4000-8000-000000000007'`,r),'t');
   assert.equal(sql(d,`SELECT state FROM "PasswordResetRequest" WHERE "callerIssuer"='writer-fixture'`,r),'DONE');
   for(const q of [`UPDATE "AuthAdmissionControl" SET enabled=true`,`UPDATE "AuthPhase3Control" SET "restoreEpoch"=gen_random_uuid()`,`INSERT INTO "AuthPhase3PayloadGrant"(id) VALUES(gen_random_uuid())`,`INSERT INTO "AuthRecoveryWorkerGrant"(id) VALUES(gen_random_uuid())`,`UPDATE "AuthAdmissionReservation" SET "retentionReleaseId"=repeat('a',64)`,`DELETE FROM "Account"`,`ALTER TABLE "Account" OWNER TO ${r}`])assert.throws(()=>sql(d,q,r),error=>error.code==='42501');
   } finally { sql(d,`UPDATE "AuthAdmissionControl" SET enabled=false`); }
  });
  await t.test('BFF runtime passes actual #355 role audit and valid custody/paired-receipt state transitions',async()=>{
   const r='local_e2e_bff_runtime',d=databases[3];
   const source=file('apps/marketplace/server/auth/local-roles.ts');
   // Run the unchanged checker (only its server-only import marker is removed).
   // This test adapter executes its catalog SQL using direct restricted LOGINs;
   // it supplies no fabricated privilege answers or native business authority.
   const js=require('node:module').stripTypeScriptTypes(source.replace('import "server-only";','')).replace(/\bexport /g,'');
   const audit=Function(js+'; return {localBffPrivileges,requireLocalBffRoles};')();
   const plan=audit.localBffPrivileges;
   const catalogClient={async query(text,params=[]){
    const query=text.replace(/\$(\d+)/g,(_match,index)=>"'"+String(params[Number(index)-1]).replace(/'/g,"''")+"'");
    const rows=JSON.parse(sql(d,"SELECT COALESCE(json_agg(q),'[]'::json) FROM ("+query+") q",r));
    return {rows,rowCount:rows.length};
   },release(){}};
   await audit.requireLocalBffRoles({options:{max:3,connectionTimeoutMillis:1500,query_timeout:1500},async connect(){return catalogClient}},r,'bff_phase3');
   assert.equal(sql(d,'SELECT current_schemas(false)::text',r),'{pg_catalog,bff_phase3}');
   for(const [table,p] of Object.entries(plan)){
    assert.equal(sql(d,`SELECT has_table_privilege(current_user,'bff_phase3.${table}','SELECT')`,r),'t');
    const columns=JSON.parse(sql(d,`SELECT json_agg(json_build_object('name',a.attname,'ins',has_column_privilege(current_user,c.oid,a.attnum,'INSERT'),'upd',has_column_privilege(current_user,c.oid,a.attnum,'UPDATE'))) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='bff_phase3' AND c.relname='${table}' AND a.attnum>0 AND NOT a.attisdropped`,r));
    for(const col of columns){assert.equal(col.ins,p.insert.includes(col.name),table+'.'+col.name+' INSERT');assert.equal(col.upd,p.update.includes(col.name),table+'.'+col.name+' UPDATE')}
   }
   const id='20000000-0000-4000-8000-000000000001',epoch='20000000-0000-4000-8000-000000000002',ctx='A'.repeat(43),ce='B'.repeat(42)+'A';
   const binding=JSON.stringify({operationId:id,contextBinding:ctx,bffEpoch:ce,application:'MARKETPLACE',callerIssuer:'fixture',serviceAudience:'fixture-auth',selectionGeneration:0,operationFence:1});
   const admission=JSON.stringify({namespaceId:epoch,epoch,attemptComponent:epoch});
   const admitted=JSON.stringify({...JSON.parse(admission),attemptId:epoch});
   sql(d,`BEGIN;
    SELECT id FROM bff_local_control FOR UPDATE;
    INSERT INTO bff_local_operation(operation_id,context_id,context_epoch,action,restore_epoch,binding) VALUES('${id}','${ctx}','${ce}','LOGIN','${epoch}','${binding}');
    UPDATE bff_local_operation SET commitment=repeat('a',64),proof_deadline=now()+interval '5 minutes' WHERE operation_id='${id}';
    UPDATE bff_local_operation SET state='PREPARED',admission='${admission}' WHERE operation_id='${id}';
    UPDATE bff_local_operation SET state='ASSOCIATED',admission='${admitted}' WHERE operation_id='${id}';
    UPDATE bff_local_operation SET state='ACTIVE',auth_context_id=repeat('C',42)||'A',auth_epoch=repeat('D',42)||'A',key_id='fixture',ciphertext=decode(repeat('11',32),'hex'),expires_at=now()+interval '10 minutes' WHERE operation_id='${id}';
    INSERT INTO bff_local_receipt(operation_id,session_digest,recovery_digest,expires_at) VALUES('${id}',repeat('b',64),repeat('c',64),now()+interval '10 minutes');
    UPDATE bff_local_receipt SET confirmed_at=now() WHERE operation_id='${id}';
    INSERT INTO bff_local_csrf(digest,operation_id,context_id,context_epoch,expires_at) VALUES(repeat('d',64),'${id}',repeat('C',42)||'A',repeat('D',42)||'A',now()+interval '4 minutes');
    UPDATE bff_local_operation SET state='DISABLED',ciphertext=NULL WHERE operation_id='${id}';
    UPDATE bff_local_receipt SET disabled_at=now() WHERE operation_id='${id}'; COMMIT;`,r);
   assert.equal(sql(d,`SELECT state||'|'||(ciphertext IS NULL) FROM bff_local_operation WHERE operation_id='${id}'`,r),'DISABLED|true');
   for(const q of ['UPDATE bff_local_control SET enabled=true','DELETE FROM bff_local_operation','TRUNCATE bff_local_receipt','CREATE SEQUENCE bff_phase3.forbidden','ALTER TABLE bff_local_operation OWNER TO '+r])assert.throws(()=>sql(d,q,r),error=>error.code==='42501');
   assert.throws(()=>sql(d,'SELECT * FROM bff_local_operation','local_e2e_bff_preauth'),error=>error.code==='42501');
  });
  await t.test('valid Notification rows enforce API initial-insert/cancel-request vs worker claim privileges with SQLSTATE42501',()=>{
   const api='local_e2e_notification_api',worker='local_e2e_notification_worker';
   const denied=run=>assert.throws(run,error=>error.code==='42501');
   const id='11111111-1111-4111-8111-111111111111';
   const columns='"id","callerId","requestId","fingerprint","fingerprintKeyId","templateId","expiresAt","sendBefore","metadataDeleteAfter","updatedAt"';
   const values=`'${id}','fixture','22222222-2222-4222-8222-222222222222',repeat('a',64),'fixture','password-reset-v1','2030-01-01T00:30:00Z','2030-01-01T00:28:00Z','2030-01-08T00:30:00Z',now()`;
   // Identical otherwise-valid data is rejected for protected INSERT fields,
   // before proving that the safe-column INSERT actually succeeds.
   for(const [column,value] of [['status',"'SENDING'"],['claimId',"'33333333-3333-4333-8333-333333333333'"],['claimExpiresAt',"'2030-01-01T00:01:00Z'"],['attempts','1'],['deliveryOutcome',"'ACCEPTED'"],['providerReference',"'forged'"]])
    denied(()=>sql(databases[2],`INSERT INTO "VerificationNotification"(${columns},"${column}") VALUES(${values},${value})`,api));
   sql(databases[2],`INSERT INTO "VerificationNotification"(${columns}) VALUES(${values})`,api);
   assert.equal(sql(databases[2],`SELECT status||'|'||attempts||'|'||("claimId" IS NULL)||'|'||("claimExpiresAt" IS NULL) FROM "VerificationNotification" WHERE id='${id}'`,api),'QUEUED|0|true|true');
   const claim=`status='SENDING',"claimId"='33333333-3333-4333-8333-333333333333',"claimExpiresAt"='2030-01-01T00:01:00Z'`;
   for(const assignment of [claim,"status='CANCELLED'",'"claimId"=NULL,"claimExpiresAt"=NULL','attempts=1'])
    denied(()=>sql(databases[2],`UPDATE "VerificationNotification" SET ${assignment} WHERE id='${id}'`,api));
   sql(databases[2],`UPDATE "VerificationNotification" SET ${claim},attempts=1 WHERE id='${id}'`,worker);
   denied(()=>sql(databases[2],`UPDATE "VerificationNotification" SET "claimId"=NULL,"claimExpiresAt"=NULL WHERE id='${id}'`,api));
   sql(databases[2],`BEGIN; SELECT id FROM "VerificationNotification" WHERE id='${id}' FOR UPDATE; UPDATE "VerificationNotification" SET "cancellationRequested"=true,"updatedAt"=now() WHERE id='${id}'; COMMIT;`,api);
   assert.equal(sql(databases[2],`SELECT status||'|'||attempts||'|'||"cancellationRequested"||'|'||("claimId" IS NOT NULL) FROM "VerificationNotification" WHERE id='${id}'`,worker),'SENDING|1|true|true');
   const other=values.replace(id,'44444444-4444-4444-8444-444444444444').replace('22222222-2222-4222-8222-222222222222','55555555-5555-4555-8555-555555555555');
   denied(()=>sql(databases[2],`INSERT INTO "VerificationNotification"(${columns}) VALUES(${other})`,worker));
   sql(databases[2],'CREATE SCHEMA foreign_service; CREATE TABLE foreign_service.secret(id int)');
   for(const r of [api,worker])denied(()=>sql(databases[2],'SELECT * FROM foreign_service.secret',r));
  });
  await t.test('ordinary default SELECT is rejected before a future object exists',()=>{
   const query="SELECT to_regclass('public.future_leak') IS NULL";
   assert.equal(sql(databases[1],query),'t');
   sql(databases[1],'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO local_e2e_auth_runtime');
   assert.throws(()=>provision('auth_runtime'),error=>error.code==='P0001' && /Unapproved effective default privileges/.test(error.message));
   assert.equal(sql(databases[1],query),'t');
   sql(databases[1],'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE SELECT ON TABLES FROM local_e2e_auth_runtime');
   provision('auth_runtime');
   sql(databases[1],'CREATE TABLE public.future_leak(id int)');
   assert.throws(()=>sql(databases[1],'SELECT * FROM public.future_leak','local_e2e_auth_runtime'),error=>error.code==='42501');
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
