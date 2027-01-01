// Actual #426 Auth registry + Learning bridge, with mocked durable replay,
// encrypted custody and independently current policy/control. No live calls.
require('reflect-metadata');
const assert=require('node:assert/strict'),{test}=require('node:test'),{generateKeyPairSync,randomBytes,sign}=require('node:crypto');
const {HttpException}=require('../../../auth/node_modules/@nestjs/common');
const {LearningDelegationRegistry}=require('../../../auth/dist/service-auth/learning-delegation-registration');
const {createRegisteredLearningAdmission,createRegisteredLearningBridgePorts}=require('../../dist/registered-bridge-ports');
const {fixture}=require('../fixtures/registered-bridge.cjs');
const pairs={old:generateKeyPairSync('rsa',{modulusLength:2048}),next:generateKeyPairSync('rsa',{modulusLength:2048})};
function registered(){
 const f=fixture(),now=Date.now(),issuer={id:'issuer-fixture',version:1,state:'APPROVED',issuer:f.reg.issuer,subject:f.reg.subject,notBeforeMs:now-1000,expiresAtMs:now+60000,
  keys:Object.entries(pairs).map(([kid,k])=>({kid,publicKey:k.publicKey,state:'ACTIVE',notBeforeMs:now-1000,expiresAtMs:now+60000}))};
 const receiver={id:f.reg.id,version:1,state:'APPROVED',issuerId:issuer.id,issuerVersion:1,grantIssuer:'owner-fixture',grantIssuerVersion:1,receiverIssuer:'urn:gigzlk:local:service:learning',receiverSubject:'urn:gigzlk:local:service:learning',audience:f.reg.audience,authAudience:f.reg.authAudience,callerScope:f.reg.callerScope,restoreEpoch:f.reg.restoreEpoch,notBeforeMs:now-1000,expiresAtMs:now+60000,permissions:['READ','READ_PROGRESS','DISCLOSE']};
 const current=e=>{if(!f.flags.registered||!f.flags.restore||f.revokedKids.has(e.key.kid))throw Error('PRIVATE_REGISTERED_CONTROL');};
 const authority={assertRegistryCurrent:current,async resolve(e,target,signal){signal.throwIfAborted();const a=f.receipts.get(e.assertionId);
  if(!a||a.ticket.registration.id!==e.receiver.id||a.ticket.registration.version!==e.receiver.version||a.ticket.learnerId!==target.learnerId||a.ticket.sessionId!==target.sessionId||a.ticket.courseId!==target.courseId||a.ticket.path!==target.path)throw new HttpException({code:'NOT_FOUND'},404);
  if(!f.flags.session)throw new HttpException({code:'SESSION_INVALID'},401);
  if(f.flags.resource!=='PRESENT')throw new HttpException({code:f.flags.resource==='FOREIGN'?'NOT_FOUND':'FORBIDDEN'},f.flags.resource==='FOREIGN'?404:403);
  return{grantIssuer:'owner-fixture',grantIssuerVersion:1,grantId:a.delegationId,grantVersion:a.delegationVersion,issuerId:e.issuer.id,issuerVersion:e.issuer.version,receiverId:e.receiver.id,receiverVersion:e.receiver.version,assertionId:e.assertionId,keyId:e.key.kid,target,
   session:{accountId:f.learnerId,sessionId:f.sessionId,expiresAtMs:a.ticket.sessionExpiresAt},expiresAtMs:a.ticket.expiresAt,permissions:[...target.actions],resource:'PRESENT'};
 },requireCurrent(_phase,e){current(e.invocation);const a=f.receipts.get(e.invocation.assertionId);if(!a||a.delegationId!==e.grant.grantId||a.delegationVersion!==e.grant.grantVersion)throw Error('PRIVATE_RECEIPT_CHANGE');if(!f.flags.session)throw new HttpException({code:'SESSION_INVALID'},401);}};
 f.options.owner=new LearningDelegationRegistry([issuer],[receiver],authority);
 // sign() needs the private key, never return/store it in custody or receipts.
 const signed=(kid='old',changes={})=>{const sec=Math.floor(Date.now()/1000),encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url'),text=encode({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid})+'.'+encode({iss:f.reg.issuer,sub:f.reg.subject,aud:f.reg.audience,jti:randomBytes(16).toString('hex'),iat:sec,exp:sec+30,...changes});return text+'.'+sign('sha256',Buffer.from(text),(pairs[kid]??pairs.old).privateKey).toString('base64url');};
 return{...f,issuer,receiver,authority,signed};
}
const compose=f=>createRegisteredLearningAdmission(f.env,f.options,f.settings),denied=e=>e.getStatus?.()===503&&e.getResponse().code==='AUTH_UNAVAILABLE';
const admit=(b,f,value=f.signed(),target=f.target)=>b.admit(f.request(value,target),target,new AbortController().signal);
test('real #426 descriptor and signed registration compose existing LearningBridgePorts, not a new wire parser',async()=>{
 const f=registered(),b=compose(f),s=await admit(b,f);assert.equal(s.accessToken,'SYNTHETIC_SERVER_ONLY');assert.equal(s.callerIssuer,f.reg.issuer);assert.equal(f.flags.consumeCalls,1);
 const {accessToken,...e}=s;assert.ok(accessToken);b.requireCurrent({...e,sessionExpiresAt:f.control.issuedAt+60000},'DISCLOSE');
 assert.ok(!JSON.stringify([...f.receipts.values()]).includes('SYNTHETIC_SERVER_ONLY'));
});
test('real native registration pending/revoked/absent and wrong service audience deny before original receipt admission',async()=>{
 for(const state of ['PENDING','REVOKED','ABSENT']){const f=registered();f.options.owner=new LearningDelegationRegistry(state==='ABSENT'?[]:[f.issuer],state==='ABSENT'?[]:[{...f.receiver,state}],f.authority);
  await assert.rejects(()=>admit(compose(f),f),denied);assert.equal(f.flags.consumeCalls,0);
 }
 for(const patch of [{aud:'urn:gigzlk:local:auth'},{iss:'urn:unregistered'},{sub:'browser'}]){const f=registered();await assert.rejects(()=>admit(compose(f),f,f.signed('old',patch)),denied);assert.equal(f.flags.custodyCalls,0);}
});
test('actual RSA unknown kid, overlap, retired key and stale receiver scope fail closed',async()=>{
 const f=registered();await admit(compose(f),f,f.signed('next'));f.revokedKids.add('old');await assert.rejects(()=>admit(compose(f),f),denied);await assert.rejects(()=>admit(compose(f),f,f.signed('missing')),denied);
 const g=registered();g.options.registration={...g.registration,callerScope:'foreign'};await assert.rejects(()=>admit(compose(g),g),denied);assert.equal(g.flags.consumeCalls,0);
 const h=registered();h.options.owner=new LearningDelegationRegistry([{...h.issuer,keys:h.issuer.keys.map(k=>({...k,state:'RETIRED'}))}],[h.receiver],h.authority);await assert.rejects(()=>admit(compose(h),h),denied);
});
test('cross-package fixed 403/404/native SESSION_INVALID survive; provider/service proof 401 never impersonates a user failure',async()=>{
 for(const [mode,status,code] of [['DENIED',403,'FORBIDDEN'],['FOREIGN',404,'NOT_FOUND'],['SESSION',401,'SESSION_INVALID']]){const f=registered();if(mode==='SESSION')f.flags.session=false;else f.flags.resource=mode;await assert.rejects(()=>admit(compose(f),f),e=>e.getStatus()===status&&e.getResponse().code===code);assert.equal(f.flags.custodyCalls,0);}
 const f=registered();f.bindings.consumeInvocation=async()=>{throw new HttpException({code:'SERVICE_AUTH_INVALID',rawToken:'PRIVATE'},401);};await assert.rejects(()=>admit(compose(f),f),e=>denied(e)&&!JSON.stringify(e.getResponse()).includes('PRIVATE'));
});
test('direct ports cannot read custody without current Member 4 resource/disclosure authority',async()=>{
 const f=registered();f.bindings.requireCurrent=()=>{throw new HttpException({code:'FORBIDDEN'},403);};const p=createRegisteredLearningBridgePorts(f.env,f.options),v=p.verifyServiceAssertion(f.signed(),{issuer:f.reg.issuer,subject:f.reg.subject,audience:f.reg.audience});
 await assert.rejects(()=>p.consumeInvocation(v,f.target,new AbortController().signal),e=>e.getStatus()===403);assert.equal(f.flags.custodyCalls,0);
});
test('timeout retains original replay identity across composition recreation, with zero replacement or late custody reads',async()=>{
 const f=registered();f.options.registration={...f.registration,preflightMs:25};let release;f.flags.holdConsume=new Promise(r=>{release=r;});const token=f.signed(),b=compose(f);
 await assert.rejects(()=>admit(b,f,token),denied);assert.equal(f.receipts.size,1);release();await new Promise(r=>setImmediate(r));f.flags.holdConsume=null;
 await assert.rejects(()=>admit(compose(f),f,token),denied);assert.equal(f.receipts.size,1);assert.equal(f.flags.custodyCalls,0);
});
test('native owner fast timeout does not release receiver capacity while underlying authorization is still withheld',async()=>{
 const f=registered();f.options.registration={...f.registration,preflightMs:25};let release;const hold=new Promise(r=>{release=r;}),resolve=f.authority.resolve;
 f.authority.resolve=async(...args)=>{await hold;return resolve(...args);};const b=compose(f);
 await assert.rejects(()=>admit(b,f),denied);await assert.rejects(()=>admit(b,f),denied);assert.equal(f.flags.consumeCalls,1);assert.equal(f.flags.custodyCalls,0);
 release();await new Promise(r=>setTimeout(r,10));assert.equal(f.receipts.size,1);
});
