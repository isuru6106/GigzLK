// Actual merged Auth/Contract controllers, RSA validation, Prisma/pg and durable
// replay stores. Registrations, grants and owner projections are synthetic only.
// Requires dependencies/builds in Auth, Contract, Learning and Crew in THIS checkout.
require('reflect-metadata');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync,writeFileSync,readdirSync,mkdtempSync}=require('node:fs');
const {resolve,join}=require('node:path');
const {randomUUID,generateKeyPairSync,sign,randomBytes}=require('node:crypto');
const root=resolve(__dirname,'../../..');
const {Pool}=require('../node_modules/pg');
const authRequire=p=>require(join(root,'services/auth',p));
const contractRequire=p=>require(join(root,'services/contract',p));
const {Test}=authRequire('node_modules/@nestjs/testing');
const {MarketplaceSessionCheckController}=authRequire('dist/sessions/marketplace-session-check.controller');
const {MarketplaceSessionStateService}=authRequire('dist/sessions/marketplace-session-state.service');
const {InternalAuthHttpService}=authRequire('dist/service-auth/internal-auth-http.service');
const {AssertionAdmissionService}=authRequire('dist/service-auth/assertion-admission.service');
const {AssertionKeysService}=authRequire('dist/service-auth/assertion-keys.service');
const {AssertionReplayService}=authRequire('dist/service-auth/assertion-replay.service');
const {AccessSigningKeyService}=authRequire('dist/access-tokens/access-signing-key.service');
const {DatabaseService}=authRequire('dist/database.service');
const {configureHttp}=authRequire('dist/configure-http');
const {createContractApp}=contractRequire('dist/runtime');
const {runtimeConfig}=contractRequire('dist/runtime-config');
const {applyMigrations}=contractRequire('dist/migrations');
const {ForbiddenException}=contractRequire('node_modules/@nestjs/common');
test('M4 membership clients against native Auth/Contract with disposable PostgreSQL',async t=>{
 const manifest=resolve(process.env.MEMBER4_SLICE4_FIXTURE||'');
 const f=JSON.parse(readFileSync(manifest,'utf8').replace(/^\uFEFF/,''));
 assert.equal(f.purpose,'member4-slice4-disposable-only');
 assert.equal(resolve(f.data),join(resolve(manifest,'..'),'postgres-data'));
 assert.equal(readFileSync(join(f.data,'PG_VERSION'),'utf8').trim(),'17');
 const url=db=>{const u=new URL('postgresql://127.0.0.1:'+f.port+'/'+db);u.username=f.user;u.password=f.password;return u.href;};
 const fixtureDir=mkdtempSync(join(resolve(manifest,'..'),'joint-'));
 const authUrl=new URL(url('gigzlk_auth_test')),contractUrl=new URL(url('gigzlk_contract_runtime_test'));
 // Prisma's receiver uses its default public schema. Give it a new database;
 // pg-only Contract can use a fresh schema. Neither adopts existing state.
 const authDatabase='consumer_auth_'+randomBytes(8).toString('hex'),contractSchema='consumer_contract_'+randomBytes(8).toString('hex');
 const admin=new Pool({connectionString:authUrl.href}),contractAdmin=new Pool({connectionString:contractUrl.href});
 await admin.query('CREATE DATABASE '+authDatabase);await contractAdmin.query('CREATE SCHEMA '+contractSchema);
 authUrl.pathname='/'+authDatabase;contractUrl.searchParams.set('options','-c search_path='+contractSchema);
 const ap=new Pool({connectionString:authUrl.href}),cp=new Pool({connectionString:contractUrl.href});
 let authApp,contractApp;
 const prior={...process.env};
 try {
  for(const name of readdirSync(join(root,'services/auth/prisma/migrations')).sort()){
   if(name==='migration_lock.toml')continue;
   await ap.query(readFileSync(join(root,'services/auth/prisma/migrations',name,'migration.sql'),'utf8'));
  }
  await applyMigrations({connectionString:contractUrl.href});
  const services=['LEARNING','CREW'].map(consumer=>{const keys=generateKeyPairSync('rsa',{modulusLength:2048});return {consumer,keys,issuer:'urn:gigzlk:test:slice4:'+consumer.toLowerCase()};});
  const access=generateKeyPairSync('rsa',{modulusLength:2048});
  writeFileSync(join(fixtureDir,'access-private.pem'),access.privateKey.export({type:'pkcs8',format:'pem'}));
  writeFileSync(join(fixtureDir,'access-public.pem'),access.publicKey.export({type:'spki',format:'pem'}));
  writeFileSync(join(fixtureDir,'issuers.json'),JSON.stringify(services.map(s=>({issuer:s.issuer,subject:s.issuer,audience:'urn:gigzlk:test:slice4:auth',keys:[{kid:'fixture',pem:s.keys.publicKey.export({type:'spki',format:'pem'})}]}))));
  // Existing session-only service slots in a disposable composition, NOT approved
  // Learning/Crew runtime registrations or permission to rename production issuers.
  Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:authUrl.href,AUTH_OPERATIONS_SERVICE_ISSUER:services[0].issuer,
   AUTH_MARKETPLACE_SERVICE_ISSUER:services[1].issuer,AUTH_ASSERTION_KEYS_FILE:join(fixtureDir,'issuers.json'),
   AUTH_ACCESS_SIGNING_KID:'fixture',AUTH_ACCESS_PRIVATE_KEY_FILE:join(fixtureDir,'access-private.pem'),
   AUTH_ACCESS_PUBLIC_KEY_FILE:join(fixtureDir,'access-public.pem'),AUTH_ACCESS_TOKEN_ISSUER:'urn:gigzlk:test:slice4:access'});
  delete process.env.AUTH_MARKETPLACE_BFF_ISSUER;delete process.env.AUTH_ADMIN_BFF_ISSUER;
  const module=await Test.createTestingModule({controllers:[MarketplaceSessionCheckController],providers:[MarketplaceSessionStateService,InternalAuthHttpService,AssertionAdmissionService,AssertionKeysService,AssertionReplayService,AccessSigningKeyService,DatabaseService]}).compile();
  authApp=module.createNestApplication({logger:false});configureHttp(authApp);await authApp.listen(0,'127.0.0.1');
  const accountId=randomUUID(),sessionId=randomUUID(),publisherId=randomUUID(),assignmentId=randomUUID(),now=new Date(Math.floor(Date.now()/1000)*1000),expiry=new Date(Date.now()+300000);
  await ap.query('INSERT INTO "Account" (id,email,"emailNormalized","passwordHash",status,"emailVerifiedAt","updatedAt") VALUES ($1,$2,$2,$3,\'ACTIVE\',$4,$4)',[accountId,'synthetic-'+accountId+'@example.invalid','not-a-password',now]);
  await ap.query('INSERT INTO "AuthSession" (id,"accountId",audience,"expiresAt","authenticatedAt") VALUES ($1,$2,\'MARKETPLACE\',$3,$4)',[sessionId,accountId,expiry,now]);
  await cp.query('INSERT INTO accepted_contract(id,assignment_id,source_offer_id,publisher_id,worker_id,payload) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),assignmentId,randomUUID(),publisherId,accountId,{}]);
  let allowed=true,revokeSession=false;
  const grants={async resolve(identity,action,resource){return {grantId:randomUUID(),keyId:identity.keyId,assertionId:identity.assertionId,grantVersion:1,grantIssuer:'urn:gigzlk:test:owner',callerIssuer:identity.issuer,callerSubject:identity.subject,audience:identity.audience,action,resource,issuedAtMs:Date.now(),expiresAtMs:identity.expiresAt*1000,membershipFields:['participantAccountIds'],check(_phase,e){if(!allowed||e.resource!==assignmentId||action!=='READ_ASSIGNMENT_MEMBERSHIP')throw new ForbiddenException();}};}};
  const composition={assertCurrent(){},create(){return {async requireOperation(){throw new ForbiddenException();}};},crossService(){return {audience:'urn:gigzlk:test:slice4:contract',registrations:services.map(s=>({consumer:s.consumer,actions:['READ_ASSIGNMENT_MEMBERSHIP'],identity:{issuer:s.issuer,subject:s.issuer,audience:'urn:gigzlk:test:slice4:contract',keys:new Map([['fixture',s.keys.publicKey]])}})),grants,source:{async resolveAcceptedOffer(){throw Error('No mutation source');}},owners:{async membership(_ctx,id,rev){if(revokeSession)await ap.query('UPDATE "AuthSession" SET "revokedAt"=clock_timestamp() WHERE id=$1',[sessionId]);return {assignmentId:id,contractRevision:rev,fields:{participantAccountIds:[accountId,publisherId]}};}}};}};
  contractApp=await createContractApp(runtimeConfig({CONTRACT_DATABASE_URL:contractUrl.href,CORE_SPINE_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',NODE_ENV:'test'}),composition);await contractApp.listen(0,'127.0.0.1');
  const accessToken=authApp.get(AccessSigningKeyService).sign({issuer:process.env.AUTH_ACCESS_TOKEN_ISSUER,accountId,sessionId,sessionExpiresAt:expiry,authenticatedAt:now}).accessToken;
  // Exercise cold Prisma/HTTP initialization separately from the client's fixed
  // 3000ms Auth phase. This test proves warmed compatibility, not a cold-start SLA.
  const warm=await fetch((await authApp.getUrl())+'/internal/v1/auth/session/check',{method:'POST',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+assertion(services[0],'urn:gigzlk:test:slice4:auth'),'Content-Type':'application/json'},body:JSON.stringify({accessToken})});
  assert.equal(warm.status,200);await warm.arrayBuffer();
  const ctx={accountId,sessionId,validUntilMs:Date.now()+30000,assignmentId,contractRevision:1,workerAccountId:accountId,publisherAccountId:publisherId};
  const clients=[];
  for(const s of services)await t.test(s.consumer+' native receiver flow and current membership denial',async()=>{
   const {createMembershipInputs}=require(join(root,'services',s.consumer==='LEARNING'?'learning':'crew-dispatch','dist/consumer-clients'));
   const client=createMembershipInputs({NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',CREW_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'},
    {authOrigin:await authApp.getUrl(),contractOrigin:await contractApp.getUrl(),allowLoopbackHttp:true,issuer:s.issuer,subject:s.issuer,keyId:'fixture',privateKey:s.keys.privateKey,authAudience:'urn:gigzlk:test:slice4:auth',contractAudience:'urn:gigzlk:test:slice4:contract',overallMs:5000},
    {assertCurrent(){},requireRead(binding){assert.equal(binding.accountId,accountId);assert.equal(binding.assignmentId,assignmentId);}});
   clients.push(client);assert.equal((await client.read(ctx,accessToken)).checkedAccountId,accountId);
   allowed=false;await assert.rejects(()=>client.read(ctx,accessToken));allowed=true;
  });
  function assertion(s,aud,changes={}){const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),at=Math.floor(Date.now()/1000);const h=encode({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid:'fixture'}),p=encode({iss:s.issuer,sub:s.issuer,aud,jti:randomBytes(16).toString('hex'),iat:at,exp:at+30,...changes}),data=h+'.'+p;return data+'.'+sign('sha256',Buffer.from(data),s.keys.privateKey).toString('base64url');}
  const service=services[0],authOrigin=await authApp.getUrl(),contractOrigin=await contractApp.getUrl();
  const sessionRequest=token=>fetch(authOrigin+'/internal/v1/auth/session/check',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({accessToken})});
  await t.test('Auth durable replay rejects a reused assertion',async()=>{const token=assertion(service,'urn:gigzlk:test:slice4:auth');assert.equal((await sessionRequest(token)).status,200);assert.equal((await sessionRequest(token)).status,401);});
  await t.test('wrong audience, expired and forged signatures denied by native Auth',async()=>{
   for(const token of [assertion(service,'wrong-audience'),assertion(service,'urn:gigzlk:test:slice4:auth',{iat:1,exp:2}),assertion({...service,keys:access},'urn:gigzlk:test:slice4:auth')])assert.equal((await sessionRequest(token)).status,401);
  });
  await t.test('session-only issuer cannot acquire login authority',async()=>{
   let called=false;await assert.rejects(()=>authApp.get(InternalAuthHttpService).execute({method:'POST',originalUrl:'/internal/v1/auth/login',rawHeaders:['Authorization','Bearer '+assertion(service,'urn:gigzlk:test:slice4:auth')]},()=>{called=true;}));assert.equal(called,false);
  });
  const membershipRequest=(token,path='/membership')=>fetch(contractOrigin+'/internal/contracts/assignments/'+assignmentId+path,{headers:{Authorization:'Bearer '+token,'X-Contract-Revision':'1'}});
  await t.test('Contract durable replay and lookup action isolation',async()=>{
   const token=assertion(service,'urn:gigzlk:test:slice4:contract');assert.equal((await membershipRequest(token)).status,200);assert.notEqual((await membershipRequest(token)).status,200);
   assert.notEqual((await membershipRequest(assertion(service,'urn:gigzlk:test:slice4:contract'),'/completion-evidence')).status,200);
   assert.equal((await cp.query('SELECT count(*)::int n FROM accepted_contract')).rows[0].n,1);
  });
  await t.test('native outbox and handoff controls remain disabled',async()=>{
   assert.equal((await cp.query('SELECT enabled FROM contract_http_control')).rows[0].enabled,false);
   assert.equal((await cp.query('SELECT enabled FROM contract_event_control')).rows[0].enabled,false);
  });
  await t.test('session revoked during Contract lookup prevents final facts disclosure',async()=>{
   revokeSession=true;
   await assert.rejects(()=>clients[0].read(ctx,accessToken),e=>e.getStatus()===401);
   assert.equal((await ap.query('SELECT "revokedAt" IS NOT NULL revoked FROM "AuthSession" WHERE id=$1',[sessionId])).rows[0].revoked,true);
  });
 } finally {
  if(contractApp)await contractApp.close();if(authApp)await authApp.close();
  await Promise.all([ap.end(),cp.end(),admin.end(),contractAdmin.end()]);
  for(const k of Object.keys(process.env))if(!(k in prior))delete process.env[k];Object.assign(process.env,prior);
 }
});
