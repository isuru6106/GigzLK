// Synthetic trusted admission/local-fence fixtures; no production verifier or grants.
require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {HttpException}=require('@nestjs/common');
const {createLearningReadAuthority}=require('../dist/auth-read-authority');
const env={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
function fixture(patch={}){
 const reg={id:'bff-read-v1',version:1,issuer:'urn:gigzlk:local:bff:marketplace',subject:'urn:gigzlk:local:bff:marketplace',audience:'urn:gigzlk:local:learning',authAudience:'urn:gigzlk:local:auth',callerScope:'marketplace-learning-read-v1',restoreEpoch:randomUUID(),preflightMs:1000};
 const learnerId=randomUUID(),sessionId=randomUUID(),courseId=randomUUID(),calls=[],denied=new Set();let available=true,revoked=false,sessionCalls=0,asynchronous=false;
 const admitted=new Set();
 const admission={assertCurrent(){if(!available)throw Error('Unavailable protected control');},async admit(req,target){
  if(req.headers?.authorization!=='Bearer trusted-fixture-proof')throw new HttpException({code:'SERVICE_AUTH_INVALID'},401);
  const now=Date.now(),source=Object.freeze({invocationId:randomBytes(16).toString('hex'),registrationId:reg.id,registrationVersion:reg.version,callerIssuer:reg.issuer,callerSubject:reg.subject,serviceAudience:reg.audience,callerScope:reg.callerScope,delegationId:'delegation-fixture-v1',delegationVersion:1,restoreEpoch:reg.restoreEpoch,...target,learnerId,sessionId,issuedAt:now,expiresAt:now+10000,accessExpiresAt:now+20000,accessToken:'server-held-fixture-credential',...patch});admitted.add(source);return source;
 },requireCurrent(e,action){assert.equal(Object.hasOwn(e,'accessToken'),false);assert.ok(Object.isFrozen(e));calls.push(action);if(asynchronous)return Promise.resolve();if(revoked)throw new HttpException({code:'SESSION_INVALID'},401);if(denied.has(action))throw new HttpException({code:'FORBIDDEN'},403);}};
 const sessions={async check(token,signal){sessionCalls++;signal.throwIfAborted();assert.equal(token,'server-held-fixture-credential');return {status:'ACTIVE',accountId:learnerId,sessionId,audience:'marketplace',sessionExpiresAt:Date.now()+30000};}};
 const request=(suffix='')=>({method:'GET',url:'/api/v1/learning/courses/'+courseId+suffix,headers:{authorization:'Bearer trusted-fixture-proof','x-learner-id':randomUUID(),'x-role':'ADMIN'}});
 return {reg,admission,sessions,learnerId,sessionId,courseId,calls,denied,request,get sessionCalls(){return sessionCalls;},available:v=>{available=v;},revoked:v=>{revoked=v;},asynchronous:v=>{asynchronous=v;}};
}
test('Learning adapter requires explicit reviewed registration and complete ports',()=>{
 const f=fixture();assert.throws(()=>createLearningReadAuthority({},f.reg,f.admission,f.sessions));
 assert.throws(()=>createLearningReadAuthority(env,f.reg,undefined,f.sessions));
 assert.throws(()=>createLearningReadAuthority(env,{...f.reg,audience:f.reg.authAudience},f.admission,f.sessions));
 assert.throws(()=>createLearningReadAuthority(env,{...f.reg,preflightMs:3001},f.admission,f.sessions));
});
test('valid invocation resolves only Auth-confirmed learner and creates opaque, invocation-local proof',async()=>{
 const f=fixture(),ports=createLearningReadAuthority(env,f.reg,f.admission,f.sessions),proof=await ports.authenticate(f.request());
 assert.ok(Object.isFrozen(proof));assert.deepEqual(Object.keys(proof),[]);
 assert.deepEqual(await ports.resolve(proof),{learnerId:f.learnerId,callerScope:f.reg.callerScope});
 const count=f.sessionCalls;for(const action of ['READ','DISCLOSE'])assert.equal(ports.requireRead(proof,action,{courseId:f.courseId,learnerId:f.learnerId,callerScope:f.reg.callerScope}),undefined);
 assert.equal(f.sessionCalls,count,'no session network lookup in local callbacks');
 assert.throws(()=>ports.requireRead(Object.freeze({}),'READ',{courseId:f.courseId,learnerId:f.learnerId,callerScope:f.reg.callerScope}));
 assert.throws(()=>ports.requireRead(proof,'READ_PROGRESS',{courseId:f.courseId,learnerId:f.learnerId,callerScope:f.reg.callerScope}),e=>e.getStatus()===403);
});
test('browser identity headers never replace trusted BFF admission',async()=>{
 const f=fixture(),ports=createLearningReadAuthority(env,f.reg,f.admission,f.sessions),request=f.request();
 request.headers={authorization:'Bearer browser-user-token','x-learner-id':f.learnerId,'x-account-id':f.learnerId,'x-session-id':f.sessionId,'x-role':'ADMIN'};
 await assert.rejects(()=>ports.authenticate(request),e=>e.getStatus()===401&&e.getResponse().code==='SERVICE_AUTH_INVALID');assert.equal(f.sessionCalls,0);
});
for(const patch of [{callerIssuer:'other'},{callerSubject:'other'},{registrationVersion:2},{delegationVersion:0},{restoreEpoch:randomUUID()},
 {path:'/api/v1/learning/courses/'+randomUUID()},{actions:['READ','DISCLOSE','READ_PROGRESS']},{actions:['CREATE','DISCLOSE']},{expiresAt:0}]){
 test('changed invocation/delegation association fails closed '+JSON.stringify(patch),async()=>{
  const f=fixture(patch),ports=createLearningReadAuthority(env,f.reg,f.admission,f.sessions);
  await assert.rejects(()=>ports.authenticate(f.request()),e=>e.getStatus()===503);assert.equal(f.sessionCalls,0);
 });
}
test('progress is bound to its learner/resource and local grant versions remain independently revocable',async()=>{
 const f=fixture(),ports=createLearningReadAuthority(env,f.reg,f.admission,f.sessions),proof=await ports.authenticate(f.request('/progress'));
 const scope={courseId:f.courseId,learnerId:f.learnerId,callerScope:f.reg.callerScope};
 assert.equal(ports.requireRead(proof,'READ_PROGRESS',scope),undefined);
 for(const changed of [{...scope,learnerId:randomUUID()},{...scope,courseId:randomUUID()},{...scope,callerScope:'other'}])assert.throws(()=>ports.requireRead(proof,'DISCLOSE',changed),e=>e.getStatus()===403);
 f.denied.add('DISCLOSE');assert.throws(()=>ports.requireRead(proof,'DISCLOSE',scope),e=>e.getStatus()===403);
 assert.equal(ports.requireRead(proof,'READ_PROGRESS',scope),undefined);
 f.revoked(true);assert.throws(()=>ports.requireRead(proof,'READ_PROGRESS',scope),e=>e.getStatus()===401);
 assert.equal(f.sessionCalls,1,'revocation checkpoint is local and performs no remote lookup');
});
test('revoked sessions and unavailable local authority never become action grants',async()=>{
 const f=fixture();f.sessions.check=async()=>{throw new HttpException({code:'SESSION_INVALID'},401);};
 await assert.rejects(()=>createLearningReadAuthority(env,f.reg,f.admission,f.sessions).authenticate(f.request()),e=>e.getStatus()===401);
 const g=fixture(),ports=createLearningReadAuthority(env,g.reg,g.admission,g.sessions),proof=await ports.authenticate(g.request());
 g.available(false);assert.throws(()=>ports.requireRead(proof,'READ',{courseId:g.courseId,learnerId:g.learnerId,callerScope:g.reg.callerScope}),e=>e.getStatus()===503);
});
test('incorrect Auth account/session association and asynchronous local callbacks deny',async()=>{
 const f=fixture();f.sessions.check=async()=>({status:'ACTIVE',accountId:randomUUID(),sessionId:f.sessionId,audience:'marketplace',sessionExpiresAt:Date.now()+30000});
 await assert.rejects(()=>createLearningReadAuthority(env,f.reg,f.admission,f.sessions).authenticate(f.request()),e=>e.getStatus()===503);
 const g=fixture();g.asynchronous(true);await assert.rejects(()=>createLearningReadAuthority(env,g.reg,g.admission,g.sessions).authenticate(g.request()),e=>e.getStatus()===503);
});
test('preflight uncertainty is bounded and no path/query/mutation alias is admitted',async()=>{
 const f=fixture(),reg={...f.reg,preflightMs:20};f.admission.admit=()=>new Promise(()=>{});
 await assert.rejects(()=>createLearningReadAuthority(env,reg,f.admission,f.sessions).authenticate(f.request()),e=>e.getStatus()===503);assert.equal(f.sessionCalls,0);
 const g=fixture(),ports=createLearningReadAuthority(env,g.reg,g.admission,g.sessions);
 for(const req of [{...g.request(),method:'POST'},g.request('?learnerId='+g.learnerId),g.request('/lessons'),g.request('/progress?x=1')])await assert.rejects(()=>ports.authenticate(req),e=>e.getStatus()===403);
});
