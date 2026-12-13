// Synthetic owner grants and HTTP fixtures. No production registration is implied.
require('reflect-metadata');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync,randomUUID,verify}=require('node:crypto');
const {createServer}=require('node:http');
const {createMembershipInputs}=require('../dist/consumer-clients');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const env={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',CREW_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
const context=()=>{const accountId=randomUUID();return {accountId,workerAccountId:accountId,publisherAccountId:randomUUID(),sessionId:randomUUID(),assignmentId:randomUUID(),contractRevision:1,validUntilMs:Date.now()+10000};};
function settings(origin){return {authOrigin:origin,contractOrigin:origin,allowLoopbackHttp:true,issuer:'synthetic-service',subject:'synthetic-service',keyId:'synthetic-key',privateKey,authAudience:'synthetic-auth',contractAudience:'synthetic-contract',overallMs:5000};}
async function fixture(t,ctx,mode='valid'){
 const seen=[],grants=[],jtis=new Set();let active=true;
 const server=createServer(async(req,res)=>{
  seen.push(req.url);let text='';for await(const c of req)text+=c;
  const token=req.headers.authorization.slice(7),[h,p,s]=token.split('.'),claims=JSON.parse(Buffer.from(p,'base64url'));
  assert.equal(verify('sha256',Buffer.from(h+'.'+p),publicKey,Buffer.from(s,'base64url')),true);
  assert.equal(claims.iss,'synthetic-service');assert.equal(claims.sub,'synthetic-service');
  assert.equal(claims.aud,req.method==='POST'?'synthetic-auth':'synthetic-contract');
  assert.match(claims.jti,/^[a-f0-9]{32}$/);assert.ok(!jtis.has(claims.jti));jtis.add(claims.jti);
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  if(mode==='timeout'){return;}
  if(mode==='redirect'){res.writeHead(302,{Location:'/elsewhere'});res.end('{}');return;}
  if(req.method==='POST'){
   assert.equal(req.url,'/internal/v1/auth/session/check');assert.deepEqual(JSON.parse(text),{accessToken:'synthetic-access'});
   if(mode==='invalid-session'||mode==='service-denied'){res.statusCode=401;res.end(JSON.stringify({code:mode==='invalid-session'?'SESSION_INVALID':'SERVICE_AUTH_INVALID'}));return;}
   res.end(JSON.stringify({status:'ACTIVE',accountId:mode==='wrong-session'?randomUUID():ctx.accountId,sessionId:ctx.sessionId,sessionExpiresAt:new Date(ctx.validUntilMs+10000).toISOString(),audience:'marketplace',authenticationMethods:['PASSWORD']}));return;
  }
  assert.equal(req.url,'/internal/contracts/assignments/'+ctx.assignmentId+'/membership');assert.equal(req.headers['x-contract-revision'],'1');
  if(mode==='oversized'){res.end(' '.repeat(8193));return;}
  if(mode==='duplicate-json'){res.end('{"assignmentId":"a","assignmentId":"b"}');return;}
  if(mode==='denied'){res.statusCode=403;res.end('{"code":"SERVICE_ACCESS_DENIED"}');return;}
  if(mode==='revoke'){active=false;}
  const ids=mode==='foreign'?[randomUUID()]:mode==='duplicate'?[ctx.accountId,ctx.accountId]:[ctx.workerAccountId,ctx.publisherAccountId];
  res.end(JSON.stringify({assignmentId:mode==='wrong-assignment'?randomUUID():ctx.assignmentId,contractRevision:mode==='wrong-revision'?2:1,fields:mode==='eligibility'?{eligible:true}:{participantAccountIds:ids}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const config=settings('http://127.0.0.1:'+server.address().port);
 if(mode==='timeout')config.overallMs=40;
 const policy={assertCurrent(){if(!active)throw Error('revoked');},requireRead(binding){assert.ok(Object.isFrozen(binding));grants.push(binding);}};
 return {seen,grants,config,policy,revoke(){active=false;},client:createMembershipInputs(env,config,policy)};
}
test('exact session and membership projection returns facts only, with fresh per-attempt assertions',async t=>{
 const ctx=context(),f=await fixture(t,ctx);const result=await f.client.read(ctx,'synthetic-access');
 assert.deepEqual(result,{assignmentId:ctx.assignmentId,contractRevision:1,participantAccountIds:[ctx.workerAccountId,ctx.publisherAccountId],checkedAccountId:ctx.accountId});
 assert.equal(f.seen.length,3);assert.ok(Object.isFrozen(result.participantAccountIds));
 assert.ok(f.grants.some(g=>g.action==='READ_ASSIGNMENT_MEMBERSHIP'&&g.resource===ctx.assignmentId&&g.audience==='synthetic-contract'));
 assert.ok(f.grants.some(g=>g.action==='POST /internal/v1/auth/session/check'&&g.resource===ctx.sessionId&&g.audience==='synthetic-auth'));
 assert.equal('eligible' in result,false);assert.equal('permission' in result,false);
});
for(const mode of ['wrong-session','wrong-assignment','wrong-revision','foreign','duplicate','eligibility','oversized','duplicate-json','redirect','timeout','revoke','denied','service-denied','invalid-session']){
 test('fails closed: '+mode,async t=>{const ctx=context(),f=await fixture(t,ctx,mode);
  await assert.rejects(()=>f.client.read(ctx,'synthetic-access'),e=>e.getStatus()===(mode==='invalid-session'?401:['foreign','duplicate','denied'].includes(mode)?403:503));
 });
}
for(const reason of ['revoked','superseded','expired'])test('deferred signing '+reason+' prevents HTTP dispatch',async t=>{
 const ctx=context(),f=await fixture(t,ctx);let version=1;const original=f.policy.requireRead;
 f.policy.requireRead=b=>{if(version!==1)throw Error('superseded');original(b);};
 const c=createMembershipInputs(env,f.config,f.policy),pending=c.read(ctx,'synthetic-access');
 // Signing is asynchronous. The immutable captured context is rechecked after it.
 const realNow=Date.now;
 try {
  if(reason==='superseded')version=2;else if(reason==='expired')Date.now=()=>ctx.validUntilMs;else f.revoke();
  await assert.rejects(()=>pending);assert.equal(f.seen.length,0);
 } finally { Date.now=realNow; }
});
test('non-parties and invalid revisions fail before any network call',async t=>{
 const ctx=context(),f=await fixture(t,ctx);
 await assert.rejects(()=>f.client.read({...ctx,accountId:randomUUID()},'synthetic-access'));
 await assert.rejects(()=>f.client.read({...ctx,contractRevision:0},'synthetic-access'));
 assert.equal(f.seen.length,0);
});
test('explicit reviewed profile, trusted endpoints, synchronous current grant and bounded key configuration required',()=>{
 const s=settings('http://127.0.0.1:1'),p={assertCurrent(){},requireRead(){}};
 for(const e of [{},{...env,NODE_ENV:'production'},{...env,LEARNING_RUNTIME_PROFILE:'invalid',CREW_RUNTIME_PROFILE:'invalid'}])assert.throws(()=>createMembershipInputs(e,s,p));
 for(const changes of [{authOrigin:'http://untrusted.test'},{contractOrigin:'https://host/path'},{overallMs:5001},{contractAudience:s.authAudience},{privateKey:publicKey}])assert.throws(()=>createMembershipInputs(env,{...s,...changes},p));
});
test('budget exhausted inside the pre-dispatch authority check makes zero fetch calls',async()=>{
 const original=global.fetch;let calls=0,checks=0;
 global.fetch=async()=>{calls++;throw Error('Must not dispatch');};
 try {
  const c=createMembershipInputs(env,{...settings('http://127.0.0.1:1'),overallMs:1000},{assertCurrent(){},requireRead(){
   if(++checks===2){const until=performance.now()+1100;while(performance.now()<until){ /* deterministic synchronous authority delay */ }}
  }});
  await assert.rejects(()=>c.read(context(),'synthetic-access'));assert.equal(checks,2);assert.equal(calls,0);
 } finally {global.fetch=original;}
});
for(const [boundary,overallMs,deadlineMs] of [['overall',40,40],['Auth phase',5000,3000]])
 for(const completion of ['resolve','reject'])test(`${boundary} deadline rejects withheld signing before late ${completion}`,async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  t.mock.method(performance,'now',()=>0);
  let callback,requests=0,outcome='PENDING';
  t.mock.method(require('node:crypto'),'sign',(_algorithm,_bytes,_key,done)=>{callback=done;});
  t.mock.method(globalThis,'fetch',async()=>{requests++;throw Error('Must not dispatch');});
  const client=createMembershipInputs(env,{...settings('http://127.0.0.1:1'),overallMs},
   {assertCurrent(){},requireRead(){}});
  const observed=client.read(context(),'synthetic-access').then(()=>{outcome='SUCCESS';},error=>{outcome=error;});
  assert.equal(typeof callback,'function');
  let completed=false;
  try {
   t.mock.timers.tick(deadlineMs-1);await new Promise(setImmediate);
   assert.equal(outcome,'PENDING');assert.equal(requests,0);
   t.mock.timers.tick(1);await new Promise(setImmediate);
   // Must reject while the RSA callback is STILL withheld, not on its completion.
   assert.notEqual(outcome,'PENDING');assert.equal(outcome.getStatus(),503);
   assert.equal(outcome.getResponse().code,'AUTH_UNAVAILABLE');assert.equal(requests,0);
   completed=true;callback(completion==='reject'?Error('Synthetic late signing failure'):null,Buffer.alloc(256));
   await new Promise(setImmediate);await observed;
   assert.equal(outcome.getStatus(),503);assert.equal(requests,0);
  } finally {
   if(!completed)callback(Error('Synthetic test cleanup'),Buffer.alloc(256));
   await observed;
  }
 });
