require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict'),{createServer}=require('node:http');
const {generateKeyPairSync,randomUUID,verify}=require('node:crypto');
const {createLearningSessionClient}=require('../dist/auth-session-client');
const env={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
test('scoped Auth client supplies facts only and separates session errors from service failures',async t=>{
 const keys=generateKeyPairSync('rsa',{modulusLength:2048}),account=randomUUID(),session=randomUUID(),seen=new Set();let status=200,mode='valid',calls=0,current=true;
 const body=()=>({status:'ACTIVE',accountId:account,sessionId:session,audience:'marketplace',sessionExpiresAt:new Date(Date.now()+60000).toISOString(),authenticationMethods:['PASSWORD']});
 const server=createServer(async(req,res)=>{calls++;assert.equal(req.method,'POST');assert.equal(req.url,'/internal/v1/auth/session/check');let text='';for await(const c of req)text+=c;assert.deepEqual(JSON.parse(text),{accessToken:'server-held-access'});
  const raw=req.headers.authorization.slice(7),[h,p,s]=raw.split('.'),header=JSON.parse(Buffer.from(h,'base64url')),claims=JSON.parse(Buffer.from(p,'base64url'));
  assert.equal(header.typ,'gigzlk-service-assertion+jwt');assert.equal(header.alg,'RS256');assert.equal(header.kid,'learning-key');
  assert.equal(verify('sha256',Buffer.from(h+'.'+p),keys.publicKey,Buffer.from(s,'base64url')),true);
  assert.equal(claims.iss,'urn:gigzlk:local:service:learning');assert.equal(claims.sub,claims.iss);assert.equal(claims.aud,'urn:gigzlk:local:auth');assert.equal(claims.exp-claims.iat,30);assert.match(claims.jti,/^[0-9a-f]{32}$/);assert.ok(!seen.has(claims.jti));seen.add(claims.jti);
  res.setHeader('Content-Type','application/json');if(mode!=='no-cache')res.setHeader('Cache-Control','no-store');res.statusCode=status;
  if(mode==='timeout')return;if(mode==='oversized')return res.end(' '.repeat(8193));if(mode==='duplicate')return res.end('{"status":"ACTIVE","status":"INVALID"}');
  const value=body();if(mode==='extra')value.roles=['ADMIN'];if(mode==='bad-date')value.sessionExpiresAt='later';
  if(mode==='revoked')return res.end('{"code":"SESSION_INVALID"}');if(mode==='service-invalid')return res.end('{"code":"SERVICE_AUTH_INVALID"}');if(mode==='service-denied')return res.end('{"code":"SERVICE_ACCESS_DENIED"}');
  res.end(JSON.stringify(value));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const settings={authOrigin:'http://127.0.0.1:'+server.address().port,allowLoopbackHttp:true,issuer:'urn:gigzlk:local:service:learning',subject:'urn:gigzlk:local:service:learning',authAudience:'urn:gigzlk:local:auth',keyId:'learning-key',privateKey:keys.privateKey,timeoutMs:1000,maxInFlight:2};
 const client=createLearningSessionClient(env,settings,()=>{if(!current)throw Error('Revoked registration');});const check=()=>client.check('server-held-access',new AbortController().signal);
 try{
  await t.test('fresh scoped assertions and immutable account/session facts grant no actions',async()=>{for(let i=0;i<2;i++){const fact=await check();assert.ok(Object.isFrozen(fact));assert.equal(fact.accountId,account);assert.equal(fact.sessionId,session);assert.equal(Object.hasOwn(fact,'roles'),false);assert.equal(Object.hasOwn(fact,'actions'),false);}assert.equal(seen.size,2);});
  await t.test('only SESSION_INVALID is classified as invalid user authority',async()=>{mode='revoked';status=401;await assert.rejects(check,e=>e.getStatus()===401&&e.getResponse().code==='SESSION_INVALID');for(const m of ['service-invalid','service-denied']){mode=m;status=m==='service-denied'?403:401;await assert.rejects(check,e=>e.getStatus()===503&&e.getResponse().code==='AUTH_UNAVAILABLE');}});
  await t.test('malformed, oversized and uncacheable facts deny without grants',async()=>{status=200;for(mode of ['extra','bad-date','duplicate','oversized','no-cache'])await assert.rejects(check,e=>e.getStatus()===503);});
  await t.test('revoked local registration denies before network and bounded timeout fails unavailable',async()=>{const before=calls;current=false;await assert.rejects(check,e=>e.getStatus()===503);assert.equal(calls,before);current=true;mode='timeout';const short=createLearningSessionClient(env,{...settings,timeoutMs:30},()=>{});await assert.rejects(()=>short.check('server-held-access',new AbortController().signal),e=>e.getStatus()===503);});
  await t.test('unsafe and unreviewed configurations reject',()=>{for(const candidate of [{...settings,allowLoopbackHttp:false},{...settings,authAudience:'marketplace'},{...settings,timeoutMs:3001},{...settings,privateKey:keys.publicKey}])assert.throws(()=>createLearningSessionClient(env,candidate,()=>{}));assert.throws(()=>createLearningSessionClient({},settings,()=>{}));});
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('withheld signing respects deadline and caller abort without late dispatch or unhandled failure',async t=>{
 const crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
 const keys=generateKeyPairSync('rsa',{modulusLength:2048});
 const settings={authOrigin:'https://auth.example.invalid',issuer:'urn:gigzlk:local:service:learning',subject:'urn:gigzlk:local:service:learning',authAudience:'urn:gigzlk:local:auth',keyId:'learning-key',privateKey:keys.privateKey,timeoutMs:30,maxInFlight:1};
 for(const outcome of ['resolve','reject','caller-abort'])await t.test(outcome,async t=>{
  let finish,signCalls=0,dispatches=0;const unhandled=[];
  t.mock.method(crypto,'sign',(...args)=>{signCalls++;finish=args.at(-1);});
  t.mock.method(globalThis,'fetch',async()=>{dispatches++;throw Error('Unexpected HTTP dispatch');});
  const observe=error=>unhandled.push(error);process.on('unhandledRejection',observe);
  try{
   const client=createLearningSessionClient(env,{...settings,timeoutMs:outcome==='caller-abort'?3000:30},()=>{});
   const controller=new AbortController(),start=performance.now();
   const result=client.check('server-held-access',controller.signal);
   if(outcome==='caller-abort')controller.abort();
   let watchdog;const guard=new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error('Signing deadline exceeded 500ms')),500);});
   try{await assert.rejects(()=>Promise.race([result,guard]),e=>e.getStatus?.()===503&&e.getResponse().code==='AUTH_UNAVAILABLE');}finally{clearTimeout(watchdog);}
   assert.ok(performance.now()-start<500);assert.equal(signCalls,1);assert.equal(dispatches,0);
   // Uncancellable work still owns capacity after the caller has timed out.
   await assert.rejects(()=>client.check('server-held-access',new AbortController().signal),e=>e.getStatus()===503);assert.equal(signCalls,1);
   finish(outcome==='reject'?Error('Late signing failure'):null,Buffer.from('late-signature'));
   await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
   assert.equal(dispatches,0);assert.deepEqual(unhandled,[]);
  }finally{process.removeListener('unhandledRejection',observe);t.mock.restoreAll();}
 });
});
