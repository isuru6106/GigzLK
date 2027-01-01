require('reflect-metadata');const assert=require('node:assert/strict'),{test}=require('node:test');
const {fixture}=require('./fixtures/registered-bridge.cjs');
const {createRegisteredLearningBridgePorts,createRegisteredLearningAdmission}=require('../dist/registered-bridge-ports');
const {createLearningReadAuthority}=require('../dist/auth-read-authority');
const {HttpException}=require('@nestjs/common');
const denied=e=>e.getStatus?.()===503&&e.getResponse().code==='AUTH_UNAVAILABLE';
const compose=f=>createRegisteredLearningAdmission(f.env,f.options,f.settings);
const admit=(b,f,value=f.token(),target=f.target)=>b.admit(f.request(value,target),target,new AbortController().signal);
test('normal/unconfigured startup and DOMAIN_ATTACHMENT_READY=False cannot compose accepting ports',()=>{
 const f=fixture();assert.throws(()=>createRegisteredLearningBridgePorts(),denied);
 for(const value of [undefined,'False','false','TRUE'])assert.throws(()=>createRegisteredLearningBridgePorts({...f.env,DOMAIN_ATTACHMENT_READY:value},f.options),denied);
 assert.throws(()=>createRegisteredLearningBridgePorts({...f.env,NODE_ENV:'production'},f.options),denied);
 assert.throws(()=>createRegisteredLearningBridgePorts(f.env,{...f.options,owner:{}}),denied);assert.equal(f.flags.consumeCalls,0);
});
test('asynchronous verifier/descriptor cannot authorize or leak late unhandled rejection',async()=>{
 for(const method of ['verifyInvocation','describeInvocation']){const f=fixture();f.owner[method]=()=>Promise.reject(Error('PRIVATE_ASYNC_OWNER'));
  await assert.rejects(()=>admit(compose(f),f),denied);await new Promise(r=>setImmediate(r));assert.equal(f.flags.consumeCalls,0);
 }
});
test('registered composition flows through existing bridge and Learning authority without exposing credentials in proof',async()=>{
 const f=fixture(),b=compose(f),sessions={async check(){return{status:'ACTIVE',accountId:f.learnerId,sessionId:f.sessionId,audience:'marketplace',sessionExpiresAt:f.control.issuedAt+60000};}};
 const ports=createLearningReadAuthority(f.env,f.registration,b,sessions),proof=await ports.authenticate(f.request()),identity=await ports.resolve(proof);
 ports.requireRead(proof,'READ',{...identity,courseId:f.target.courseId});ports.requireRead(proof,'DISCLOSE',{...identity,courseId:f.target.courseId});assert.deepEqual(proof,{});
 assert.equal(f.flags.consumeCalls,1);assert.equal(f.flags.custodyCalls,1);assert.ok(!JSON.stringify([...f.receipts.values()]).includes('SYNTHETIC_SERVER_ONLY'));
});
test('unknown/retired caller, audience/scope/version mismatch deny before custody',async()=>{
 for(const mode of ['unknown','retired','unregistered','scope','audience','version']){const f=fixture();if(mode==='unregistered')f.flags.registered=false;
  if(['scope','audience','version'].includes(mode))f.flags.descriptor={registration:{...f.reg,[mode==='scope'?'callerScope':mode]:mode==='version'?2:'foreign'},invocation:{issuer:f.reg.issuer,jti:'a'.repeat(32),issuedAt:1,expiresAt:2}};
  const token=f.token(mode==='unknown'?'unknown':'old');if(mode==='retired')f.revokedKids.add('old');await assert.rejects(()=>admit(compose(f),f,token),denied);assert.equal(f.flags.custodyCalls,0);
 }
});
test('coarse action 403, concealed foreign 404 and trusted native SESSION_INVALID remain distinct and sanitized',async()=>{
 for(const [mode,status,code] of [['DENIED',403,'FORBIDDEN'],['FOREIGN',404,'NOT_FOUND'],['SESSION',401,'SESSION_INVALID']]){const f=fixture();if(mode==='SESSION')f.flags.session=false;else f.flags.resource=mode;
  await assert.rejects(()=>admit(compose(f),f),e=>e.getStatus()===status&&e.getResponse().code===code&&Object.keys(e.getResponse()).length===1);assert.equal(f.flags.custodyCalls,0);
 }
 const f=fixture();f.bindings.consumeInvocation=async()=>{throw new HttpException({code:'SESSION_INVALID',privateToken:'SECRET'},401);};await assert.rejects(()=>admit(compose(f),f),denied);
});
test('current custody, key, session and domain flag withdrawal deny after asynchronous work and at final disclosure',async()=>{
 const f=fixture(),b=compose(f),source=await admit(b,f);const {accessToken,...e}=source;assert.equal(accessToken,'SYNTHETIC_SERVER_ONLY');const evidence={...e,sessionExpiresAt:f.control.issuedAt+60000};b.requireCurrent(evidence,'DISCLOSE');
 f.revokedKids.add('old');assert.throws(()=>b.requireCurrent(evidence,'DISCLOSE'),denied);
 const g=fixture(),next=compose(g),d=await admit(next,g);g.env.DOMAIN_ATTACHMENT_READY='False';assert.throws(()=>next.assertCurrent(),denied);g.env.DOMAIN_ATTACHMENT_READY='True';assert.throws(()=>next.assertCurrent(),denied);assert.ok(d);
 const h=fixture();h.flags.custody=false;await assert.rejects(()=>admit(compose(h),h),denied);
});
test('exact receipt binding and replay denial retain original identity without replacement or second consume',async()=>{
 const f=fixture(),b=compose(f),token=f.token();await admit(b,f,token);await assert.rejects(()=>admit(b,f,token),denied);assert.equal(f.flags.consumeCalls,1);
 for(const patch of [a=>({...a,extra:true}),a=>({...a,ticket:{...a.ticket,registration:{...a.ticket.registration,version:2}}}),a=>({...a,ticket:{...a.ticket,courseId:require('node:crypto').randomUUID()}})]){const g=fixture();g.flags.mutate=patch;await assert.rejects(()=>admit(compose(g),g),denied);assert.equal(g.flags.custodyCalls,0);assert.equal(g.receipts.size,1);}
});
test('timeout/late rejection retains capacity and original uncertainty, with no late credential lookup',async()=>{
 for(const outcome of ['resolve','reject']){const f=fixture();f.registration.preflightMs=25;let release;f.flags.holdConsume=new Promise((resolve,reject)=>{release=()=>outcome==='resolve'?resolve():reject(Error('SECRET_PROVIDER'));});
  const b=compose(f),start=performance.now();await assert.rejects(()=>admit(b,f),denied);assert.ok(performance.now()-start<500);await assert.rejects(()=>admit(b,f),denied);assert.equal(f.flags.consumeCalls,1);release();await new Promise(r=>setImmediate(r));assert.equal(f.flags.custodyCalls,0);assert.equal(f.receipts.size,1);
 }
 const g=fixture();g.owner.awaitAuthorizationSettlement=async()=>{throw Error('PRIVATE_SETTLEMENT_UNCERTAIN');};const b=compose(g);
 await assert.rejects(()=>admit(b,g),denied);await assert.rejects(()=>admit(b,g),denied);assert.equal(g.flags.consumeCalls,1);assert.equal(g.flags.custodyCalls,0);
});
