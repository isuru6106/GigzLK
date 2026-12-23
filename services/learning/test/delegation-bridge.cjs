require('reflect-metadata');const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto');
const {createLearningDelegationBridge}=require('../dist/delegation-bridge'),{createLearningReadAuthority}=require('../dist/auth-read-authority');
const env={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
function fixture(){const now=Date.now(),registration={id:'registered',version:1,issuer:'urn:test:bff',subject:'urn:test:bff',audience:'urn:test:learning',authAudience:'urn:test:auth',callerScope:'read-learning',restoreEpoch:randomUUID(),preflightMs:100};const {preflightMs,...reg}=registration;
 const invocation={issuer:reg.issuer,jti:randomBytes(16).toString('hex'),issuedAt:Math.floor(now/1000),expiresAt:Math.floor(now/1000)+30};
 let control={authorityId:'independent-fixture',restoreEpoch:reg.restoreEpoch,revision:1,issuedAt:now,expiresAt:now+20000,state:'CURRENT'};
 const binding={callerIssuer:reg.issuer,serviceAudience:reg.authAudience,application:'MARKETPLACE',contextBinding:randomUUID(),operationId:randomUUID(),bffEpoch:randomUUID(),selectionGeneration:1,operationFence:2,admission:{namespaceId:randomUUID(),epoch:randomUUID(),attemptComponent:randomUUID(),attemptId:randomUUID()}};
 const courseId=randomUUID(),target={method:'GET',path:'/api/v1/learning/courses/'+courseId,courseId,actions:['READ','DISCLOSE']};
 const association={ticket:{invocationId:invocation.jti,registration:reg,binding,authenticatedContextId:randomUUID(),authenticatedEpoch:randomUUID(),...target,learnerId:randomUUID(),sessionId:randomUUID(),accessExpiresAt:now+60000,sessionExpiresAt:now+60000,issuedAt:now,expiresAt:now+10000},delegationId:'grant-one',delegationVersion:1};
 let custody={binding,...Object.fromEntries(['authenticatedContextId','authenticatedEpoch','learnerId','sessionId','accessExpiresAt','sessionExpiresAt'].map(k=>[k,association.ticket[k]])),state:'ENABLED',accessToken:'server-only-fixture-token'};
 let consumed=false,revoked=false,trusted=true,reads=0,checks=0;
 const ports={verifyServiceAssertion(_token,expected){assert.deepEqual(expected,{issuer:reg.issuer,subject:reg.subject,audience:reg.audience});if(!trusted)throw Error('PRIVATE_VERIFIER_DETAILS');return invocation;},async consumeInvocation(v){assert.equal(v.jti,invocation.jti);if(consumed)throw Error('Consumed');consumed=true;return association;},async readCustody(){reads++;return custody;},readLocalControl(){return control;},assertIndependentCurrent(c){if(!trusted||c.revision!==control.revision)throw Error('PRIVATE_CONTROL_DETAILS');},requireCurrent(a,action){assert.equal(Object.hasOwn(a,'accessToken'),false);assert.ok(Object.isFrozen(a.ticket.binding.admission));checks++;if(revoked||!a.ticket.actions.includes(action))throw Error('PRIVATE_POLICY_DETAILS');}};
 const settings={authorityId:'independent-fixture',maxControlAgeMs:30000,maxInFlight:1,maxRetained:4};
 const request={method:target.method,url:target.path,rawHeaders:['Authorization','Bearer a.b.c','X-Role','ADMIN']};
 return {registration,ports,settings,request,target,association,invocation,get control(){return control;},set control(c){control=c;},get custody(){return custody;},set custody(c){custody=c;},revoke(){revoked=true;},untrust(){trusted=false;},get reads(){return reads;},get checks(){return checks;}};
}
const denied=e=>e.getStatus?.()===503&&e.getResponse().code==='AUTH_UNAVAILABLE';
function bridge(f){return createLearningDelegationBridge(env,f.registration,f.settings,f.ports);}
const admit=(b,f)=>b.admit(f.request,f.target,new AbortController().signal);
test('bridge plugs into existing Learning authority with nonsecret synchronous post-admission checks',async()=>{const f=fixture(),b=bridge(f);const sessions={async check(){return {status:'ACTIVE',accountId:f.association.ticket.learnerId,sessionId:f.association.ticket.sessionId,audience:'marketplace',sessionExpiresAt:f.association.ticket.sessionExpiresAt};}};const ports=createLearningReadAuthority(env,f.registration,b,sessions);const proof=await ports.authenticate(f.request);assert.deepEqual(proof,{});const identity=await ports.resolve(proof);ports.requireRead(proof,'DISCLOSE',{...identity,courseId:f.target.courseId});const reads=f.reads;f.revoke();assert.throws(()=>ports.requireRead(proof,'DISCLOSE',{...identity,courseId:f.target.courseId}),denied);assert.equal(f.reads,reads);});
test('missing ports, unconfigured profile and invalid service proof cannot create authority',async()=>{const f=fixture();assert.throws(()=>createLearningDelegationBridge({},f.registration,f.settings,f.ports));assert.throws(()=>createLearningDelegationBridge(env,f.registration,f.settings,{}));for(const rawHeaders of [[],['X-Learner-Id',randomUUID()],['Authorization','Bearer a.b.c','Authorization','Bearer a.b.c']])await assert.rejects(()=>bridge(f).admit({...f.request,rawHeaders},f.target,new AbortController().signal),e=>e.getStatus()===401);f.untrust();assert.throws(()=>bridge(f),denied);});
test('strict association and custody identity mismatches deny before granting reads',async t=>{
 for(const key of ['learnerId','sessionId','authenticatedContextId','authenticatedEpoch','binding','state','extra'])await t.test(key,async()=>{const f=fixture();f.custody={...f.custody,[key]:key==='binding'?{...f.custody.binding,operationFence:3}:key==='state'?'DISABLED':randomUUID()};await assert.rejects(()=>admit(bridge(f),f),denied);});
 for(const key of ['callerScope','restoreEpoch','version'])await t.test('registration '+key,async()=>{const f=fixture();f.association.ticket.registration[key]=key==='version'?2:randomUUID();await assert.rejects(()=>admit(bridge(f),f),denied);assert.equal(f.reads,0);});
 for(const mode of ['expired','future','unknown','wrong-course','wrong-actions','missing'])await t.test(mode,async()=>{const f=fixture();if(mode==='expired')f.association.ticket.expiresAt=Date.now()-1;if(mode==='future')f.association.ticket.issuedAt=Date.now()+1000;if(mode==='unknown')f.association.extra=true;if(mode==='wrong-course')f.association.ticket.courseId=randomUUID();if(mode==='wrong-actions')f.association.ticket.actions=['READ_PROGRESS','DISCLOSE'];if(mode==='missing')f.ports.consumeInvocation=async()=>null;await assert.rejects(()=>admit(bridge(f),f),denied);});
});
test('stale, corrupt, unverified and rolled-back local control fails closed',async t=>{
 for(const patch of [{restoreEpoch:randomUUID()},{authorityId:'foreign'},{state:'RESTORED'},{revision:0},{issuedAt:Date.now()+1000},{expiresAt:Date.now()-1},{extra:true}])await t.test(JSON.stringify(patch),()=>{const f=fixture();f.control={...f.control,...patch};assert.throws(()=>bridge(f),denied);});
 const f=fixture(),b=bridge(f);f.control={...f.control,revision:2};b.assertCurrent();f.control={...f.control,revision:1};assert.throws(()=>b.assertCurrent(),denied);
});
test('timeouts retain in-flight capacity until non-cooperating lookup settles and leak no provider error',async t=>{
 for(const outcome of ['resolve','reject'])await t.test(outcome,async()=>{const f=fixture();f.registration.preflightMs=20;let release;const unhandled=[],observe=e=>unhandled.push(e);process.on('unhandledRejection',observe);f.ports.consumeInvocation=()=>new Promise((resolve,reject)=>{release=()=>outcome==='resolve'?resolve(f.association):reject(Error('PRIVATE_PROVIDER_DETAILS'));});const b=bridge(f);let timer;try{const guard=new Promise((_,fail)=>{timer=setTimeout(()=>fail(Error('Exceeded deadline')),500);});await assert.rejects(()=>Promise.race([admit(b,f),guard]),denied);await assert.rejects(()=>admit(b,f),denied);release();await new Promise(r=>setImmediate(r));assert.equal(f.reads,0);assert.deepEqual(unhandled,[]);}finally{clearTimeout(timer);process.removeListener('unhandledRejection',observe);}});
});

test('revoked delegation, asynchronous local ports and replayed admission fail closed without leaking details',async()=>{
 const f=fixture(),b=bridge(f);f.revoke();await assert.rejects(()=>admit(b,f),e=>denied(e)&&!JSON.stringify(e.getResponse()).includes('PRIVATE_'));
 for(const key of ['readLocalControl','assertIndependentCurrent','verifyServiceAssertion']){
  const f=fixture();f.ports[key]=()=>Promise.reject(Error('PRIVATE_ASYNC_DETAILS'));
  if(key==='verifyServiceAssertion')await assert.rejects(()=>admit(bridge(f),f),e=>e.getStatus()===401);
  else assert.throws(()=>bridge(f),denied);
 }
 const next=fixture(),nextBridge=bridge(next);await admit(nextBridge,next);await assert.rejects(()=>admit(nextBridge,next),e=>e.getStatus()===401);
 await new Promise(r=>setImmediate(r));
});

test('bridge rejects target aliases and changed captured evidence with no substitute authority',async()=>{
 for(const patch of [{path:'/api/v1/learning/lessons/'+randomUUID()},{path:'/api/v1/learning/courses/'+randomUUID()},{path:fixture().target.path+'?learner=other'},{actions:['READ_PROGRESS','DISCLOSE']}]){const f=fixture(),target={...f.target,...patch};await assert.rejects(()=>bridge(f).admit({...f.request,url:target.path},target,new AbortController().signal),denied);assert.equal(f.reads,0);}
 const f=fixture(),b=bridge(f),source=await admit(b,f);const {accessToken,...captured}=source;assert.equal(accessToken,'server-only-fixture-token');const e={...captured,sessionExpiresAt:f.association.ticket.sessionExpiresAt};b.requireCurrent(e,'READ');
 for(const patch of [{learnerId:randomUUID()},{callerScope:'foreign'},{delegationVersion:2},{restoreEpoch:randomUUID()},{courseId:randomUUID()}])assert.throws(()=>b.requireCurrent({...e,...patch},'READ'),denied);
});

test('millisecond ticket lifetime is distinct from second-precision service admission proof',async()=>{const f=fixture();f.association.ticket.expiresAt=f.association.ticket.issuedAt+30000;assert.ok(f.association.ticket.expiresAt>=f.invocation.expiresAt*1000);const source=await admit(bridge(f),f);assert.equal(source.expiresAt,f.association.ticket.expiresAt);});
