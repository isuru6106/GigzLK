// Isolated owner registration + native session facts, not LearningBridgePorts.
require('reflect-metadata');
const assert=require('node:assert/strict'),{test}=require('node:test');
const {generateKeyPairSync,randomUUID,randomBytes,sign}=require('node:crypto');
const {HttpException}=require('@nestjs/common');
const {DatabaseService}=require('../dist/database.service');
const {MarketplaceSessionService}=require('../dist/sessions/marketplace-session.service');
const {MarketplaceSessionStateService}=require('../dist/sessions/marketplace-session-state.service');
const {LearningDelegationRegistry}=require('../dist/service-auth/learning-delegation-registration');
const {sessionControlFixture}=require('../scripts/session-control-fixture.cjs');

test('Learning owner registration with native Auth PostgreSQL session facts (unmounted)',async t=>{
 const url=new URL(process.env.DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(url.hostname));assert.equal(url.pathname,'/gigzlk_auth_ci');
 const database=new DatabaseService(),pair=generateKeyPairSync('rsa',{modulusLength:2048}),now=Date.now(),caller='urn:gigzlk:local:bff:marketplace';
 let cleanupControl,accountId,restore=true,disclose=true,registration=true,hold;
 const issuer={id:'native-fixture-issuer',version:1,state:'APPROVED',issuer:caller,subject:caller,notBeforeMs:now-1000,expiresAtMs:now+60000,
  keys:[{kid:'native-fixture',publicKey:pair.publicKey,state:'ACTIVE',notBeforeMs:now-1000,expiresAtMs:now+60000}]};
 const receiver={id:'native-fixture-receiver',version:1,state:'APPROVED',issuerId:issuer.id,issuerVersion:1,grantIssuer:'native-owner-fixture',grantIssuerVersion:1,receiverIssuer:'urn:gigzlk:local:service:learning',receiverSubject:'urn:gigzlk:local:service:learning',audience:'urn:gigzlk:local:learning',authAudience:'urn:gigzlk:local:auth',callerScope:'marketplace-learning-read-v1',restoreEpoch:randomUUID(),notBeforeMs:now-1000,expiresAtMs:now+60000,permissions:['READ','READ_PROGRESS','DISCLOSE']};
 const token=(changes={})=>{const sec=Math.floor(Date.now()/1000),encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),text=encode({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid:'native-fixture'})+'.'+encode({iss:caller,sub:caller,aud:receiver.audience,iat:sec,exp:sec+30,jti:randomBytes(16).toString('hex'),...changes});return text+'.'+sign('sha256',Buffer.from(text),pair.privateKey).toString('base64url');};
 try{
  cleanupControl=await sessionControlFixture(database);const instant=new Date(Date.now()-2000),email='learning-owner-'+randomUUID()+'@example.invalid';
  const account=await database.client.account.create({data:{email,emailNormalized:email,passwordHash:'FIXTURE_NOT_A_PASSWORD',status:'ACTIVE',emailVerifiedAt:instant}});accountId=account.id;
  const native=await new MarketplaceSessionService(database).createForAccount(accountId,instant,1,1),state=new MarketplaceSessionStateService(database);
  const courseId=randomUUID(),target={method:'GET',path:'/api/v1/learning/courses/'+courseId,courseId,learnerId:accountId,sessionId:native.sessionId,actions:['READ','DISCLOSE']};
  const current=()=>{if(!registration||!restore)throw Error('PRIVATE_CONTROL_REVOKED');};
  const authority={assertRegistryCurrent:current,async resolve(e,target,signal){if(hold)await hold;signal.throwIfAborted();
   // Verified-claims fixture, not a browser-supplied token or deployed host.
   const sec=Math.floor(Date.now()/1000),session=await state.checkVerifiedClaims({sub:target.learnerId,sid:target.sessionId,aud:'marketplace',iat:sec,exp:sec+120,auth_time:Math.floor(instant.getTime()/1000)});
   return{grantIssuer:'native-owner-fixture',grantIssuerVersion:1,grantId:randomUUID(),grantVersion:1,issuerId:e.issuer.id,issuerVersion:e.issuer.version,receiverId:e.receiver.id,receiverVersion:e.receiver.version,assertionId:e.assertionId,keyId:e.key.kid,target,
    session:{accountId:session.accountId,sessionId:session.sessionId,expiresAtMs:session.sessionExpiresAt.getTime()},expiresAtMs:Date.now()+10000,permissions:[...target.actions],resource:'PRESENT'};},requireCurrent(_phase,_e,action){current();if(!disclose&&action==='DISCLOSE')throw new HttpException({code:'FORBIDDEN'},403);}};
  const registry=new LearningDelegationRegistry([issuer],[receiver],authority);
  await t.test('real signed issuer proof plus current native session returns opaque read-only proof',async()=>{
   const proof=await registry.authorize(registry.verifyInvocation(token(),receiver.id),target);registry.requireCurrent(proof,'READ');registry.requireCurrent(proof,'DISCLOSE');
   assert.deepEqual(Object.keys(proof),[]);assert.throws(()=>registry.requireCurrent(proof,'READ_PROGRESS'),e=>e.getStatus()===403);
   assert.equal((await database.client.authSession.findUniqueOrThrow({where:{id:native.sessionId}})).revokedAt,null);
  });
  await t.test('receiver/scope and current registration/restore denial stay unavailable; no resource permissions from session alone',async()=>{
   assert.throws(()=>registry.verifyInvocation(token({aud:receiver.authAudience}),receiver.id),e=>e.getStatus()===503);
   assert.throws(()=>registry.verifyInvocation(token(),'unknown'),e=>e.getStatus()===503);
   registration=false;assert.throws(()=>registry.verifyInvocation(token(),receiver.id),e=>e.getStatus()===503);registration=true;
   const proof=await registry.authorize(registry.verifyInvocation(token(),receiver.id),target);restore=false;assert.throws(()=>registry.requireCurrent(proof,'DISCLOSE'),e=>e.getStatus()===503);restore=true;
   disclose=false;await assert.rejects(()=>registry.authorize(registry.verifyInvocation(token(),receiver.id),target),e=>e.getStatus()===403);disclose=true;
  });
  await t.test('native revocation while owner resolution is withheld denies; existing identity is not replaced',async()=>{
   let release;hold=new Promise(r=>{release=r;});const original=registry.verifyInvocation(token(),receiver.id),pending=registry.authorize(original,target);
   await database.client.authSession.update({where:{id:native.sessionId},data:{revokedAt:new Date()}});release();await assert.rejects(()=>pending,e=>e.getStatus()===401&&e.getResponse().code==='SESSION_INVALID');hold=undefined;
   await assert.rejects(()=>registry.authorize(original,target),e=>e.getStatus()===503);
   assert.equal(await database.client.authSession.count({where:{accountId}}),1);
  });
  await t.test('native expiry remains invalid and no unauthenticated fallback or Learning/Contract writes occur',async()=>{
   await database.client.authSession.update({where:{id:native.sessionId},data:{revokedAt:null,expiresAt:new Date(Date.now()-1)}});
   await assert.rejects(()=>registry.authorize(registry.verifyInvocation(token(),receiver.id),target),e=>e.getStatus()===401);
   assert.equal(await database.client.authSession.count({where:{accountId}}),1);
  });
 }finally{
  if(accountId){await database.client.authSession.deleteMany({where:{accountId}});await database.client.account.deleteMany({where:{id:accountId}});}
  if(cleanupControl)await cleanupControl();await database.onModuleDestroy();
 }
});
