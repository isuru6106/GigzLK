// Isolated loopback HTTP + generated signing keys; all authority/provisioning
// providers are synthetic fixtures. No live Contract/Auth listener is contacted.
require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {randomUUID,randomBytes,generateKeyPairSync,sign,verify,constants}=require('node:crypto');
const {HttpException}=require('@nestjs/common');
const {createCrewAssignmentTransport:create,CREW_SIGNING_IDENTITY:identity,CREW_RECEIVER_AUDIENCE:audience}=require('../dist/assignment-transport');
const {AssignmentTransport,CrewAssignments}=require('../dist/assignments');
const {CrewModule}=require('../dist/crew.module');
const key=generateKeyPairSync('rsa',{modulusLength:2048});
const token=p=>p+'.'+randomBytes(32).toString('base64url');
const status=(s,c)=>e=>e.getStatus?.()===s&&e.getResponse().code===c&&Object.keys(e.getResponse()).length===1;
const unavailable=status(503,'ASSIGNMENT_UNAVAILABLE');
const env=()=>({NODE_ENV:'test',CREW_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',CREW_ASSIGNMENT_TRANSPORT_ENABLED:'true',CREW_ASSIGNMENT_TRANSPORT_PROFILE:'LOCAL_REVIEWED_V1'});
const work=()=>({callerScope:'fixture-publisher-scope',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),requesterId:randomUUID(),workerId:randomUUID(),roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:token('gzs1')});
const confirmed=w=>({work:w,status:'CONFIRMED',confirmation:{assignmentId:randomUUID(),contractId:randomUUID(),assignmentRevision:token('gza1'),acceptedContractRevision:token('gzc1')}});
async function fixture(t){
 const f={work:work(),env:env(),requests:[],registered:true,authorized:true,settlements:0,reservations:0,replyStatus:200,reply:null,handler:null};
 const server=createServer(async(req,res)=>{const chunks=[];for await(const b of req)chunks.push(b);const body=Buffer.concat(chunks);f.requests.push({method:req.method,url:req.url,headers:req.headers,rawHeaders:req.rawHeaders,body});if(f.handler){f.handler(req,res,body);return;}res.writeHead(f.replyStatus,{'content-type':'application/json','cache-control':'no-store'});res.end(typeof f.reply==='string'?f.reply:JSON.stringify(f.reply||confirmed(f.work)));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 f.settings={contractOrigin:'http://127.0.0.1:'+server.address().port,allowLoopbackHttp:true,issuer:identity,subject:identity,contractAudience:audience,keyId:'fixture-key-1',privateKey:key.privateKey,callerScope:f.work.callerScope,registrationVersion:1,actions:['RESOLVE_CREW_OWNER_ASSOCIATION','LOOKUP_CREW_OWNER_ASSOCIATION'],overallMs:1000};
 f.ports={assertProvisionedCurrent(){if(!f.registered)throw Error('PRIVATE_REGISTRATION_DETAILS');},requireCurrent(w,action){assert.deepEqual(w,f.work);assert.ok(f.settings.actions.includes(action));if(!f.authorized)throw Error('PRIVATE_GRANT_DETAILS');},async reserve(w){assert.deepEqual(w,f.work);f.reservations++;return{assertCurrent(){if(!f.authorized)throw Error('PRIVATE_RESERVATION_DETAILS');},async settle(){f.settlements++;f.onSettled?.();}};}};
 f.make=()=>create(f.env,f.settings,f.ports);
 return f;
}
test('disabled/unconfigured default transport and ordinary module remain denied',async()=>{
 for(const e of [{},{...env(),CREW_ASSIGNMENT_TRANSPORT_ENABLED:'false'}]){const c=create(e);assert.ok(c instanceof AssignmentTransport);await assert.rejects(()=>c.submit(work()));await assert.rejects(()=>c.lookup(work()));}
 assert.throws(()=>create(env()),unavailable);
 const provider=CrewModule.withPool({}).providers.find(p=>p.provide===CrewAssignments);const assignments=provider.useFactory();await assert.rejects(()=>assignments.prepare(null,randomUUID(),randomUUID(),randomUUID()));
});
test('valid resolve/lookup contract, service proof, canonical tokens and no Application fields',async t=>{
 const f=await fixture(t),c=f.make(),result=confirmed(f.work);f.reply=result;
 assert.deepEqual(await c.submit(f.work),result);assert.deepEqual(await c.lookup(f.work),result);
 const jtis=[];
 for(const [i,r] of f.requests.entries()){
  assert.equal(r.url,'/internal/v1/contracts/crew/operations/'+f.work.operationId+(i===0?'/resolve':''));assert.equal(r.method,i===0?'POST':'GET');
  if(i===0){assert.deepEqual(JSON.parse(r.body),f.work);assert.equal(r.headers['idempotency-key'],f.work.operationId);}else{assert.equal(r.body.length,0);assert.equal(r.headers['content-type'],undefined);assert.equal(r.headers['idempotency-key'],undefined);}
  assert.equal(r.headers.cookie,undefined);assert.ok(!r.body.toString().includes('applicationId'));
  const [h,b,s]=r.headers.authorization.slice(7).split('.'),header=JSON.parse(Buffer.from(h,'base64url')),claims=JSON.parse(Buffer.from(b,'base64url'));
  assert.deepEqual(header,{alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid:'fixture-key-1'});assert.equal(claims.iss,identity);assert.equal(claims.sub,identity);assert.equal(claims.aud,audience);assert.equal(claims.exp-claims.iat,30);assert.match(claims.jti,/^[0-9a-f]{32}$/);jtis.push(claims.jti);
  assert.ok(verify('sha256',Buffer.from(h+'.'+b),{key:key.publicKey,padding:constants.RSA_PKCS1_PADDING},Buffer.from(s,'base64url')));
 }
 assert.notEqual(...jtis);assert.equal(f.settlements,2);
});
for(const outcome of ['PENDING','UNKNOWN','REJECTED'])test('exact '+outcome+' outcome stays unchanged',async t=>{const f=await fixture(t);f.reply={work:f.work,status:outcome};assert.deepEqual(await f.make().lookup(f.work),f.reply);});
for(const [s,code,expected] of [[401,'SESSION_INVALID',401],[403,'FORBIDDEN',403],[404,'NOT_FOUND',404],[409,'CONFLICT',409],[401,'SERVICE_AUTH_INVALID',503],[401,'arbitrary',503],[403,'SERVICE_ACCESS_DENIED',503],[400,'INVALID_REQUEST',503],[503,'DOMAIN_UNAVAILABLE',503]])test('ratified error '+s+' '+code+' maps to '+expected,async t=>{const f=await fixture(t);f.replyStatus=s;f.reply={code};await assert.rejects(()=>f.make().submit(f.work),status(expected,expected===503?'ASSIGNMENT_UNAVAILABLE':code));assert.equal(f.settlements,1);});
test('arbitrary provider errors and extra error fields cannot become native user 401',async t=>{
 const f=await fixture(t);f.ports.requireCurrent=()=>{throw new HttpException({code:'SESSION_INVALID',secret:'PRIVATE_SENTINEL'},401);};await assert.rejects(()=>f.make().lookup(f.work),unavailable);assert.equal(f.requests.length,0);
 const g=await fixture(t);g.replyStatus=401;g.reply={code:'SESSION_INVALID',secret:'PRIVATE_SENTINEL'};await assert.rejects(()=>g.make().lookup(g.work),unavailable);
});
test('wrong audience, key/kid, profile or permission/config never dispatches',async t=>{
 const f=await fixture(t);
 for(const patch of [{contractAudience:'urn:gigzlk:local:auth'},{contractAudience:undefined},{issuer:'foreign'},{subject:'crew-dispatch'},{keyId:''},{keyId:'../bad'},{privateKey:undefined},{privateKey:key.publicKey},{actions:[]},{actions:['READ_ASSIGNMENT_MEMBERSHIP']},{registrationVersion:0},{overallMs:3001},{contractOrigin:'http://example.com'},{contractOrigin:f.settings.contractOrigin+'/path'}])assert.throws(()=>create(f.env,{...f.settings,...patch},f.ports),unavailable);
 for(const patch of [{CREW_ASSIGNMENT_TRANSPORT_PROFILE:'bad'},{CREW_RUNTIME_PROFILE:'DISABLED'},{NODE_ENV:'production'}])assert.throws(()=>create({...f.env,...patch},f.settings,f.ports),unavailable);
 const c=create(f.env,{...f.settings,actions:['LOOKUP_CREW_OWNER_ASSOCIATION']},f.ports);await assert.rejects(()=>c.submit(f.work),unavailable);
 f.registered=false;assert.throws(()=>f.make(),unavailable);assert.equal(f.requests.length,0);
});
test('foreign scope, malformed/noncanonical gzs1 and extra input cannot dispatch',async t=>{const f=await fixture(t),c=f.make();for(const patch of [{callerScope:'foreign'},{shiftRevision:token('gza1')},{shiftRevision:'gzs1.'+'A'.repeat(42)+'B'},{applicationId:randomUUID()}])await assert.rejects(()=>c.submit({...f.work,...patch}),unavailable);assert.equal(f.requests.length,0);});
test('strict response shape, work echo, token domain, duplicate keys, UTF8 and streaming bound',async t=>{
 for(const mode of ['work','extra','gza','gzc','duplicate','utf8','oversize','gzip','redirect'])await t.test(mode,async t=>{const f=await fixture(t),r=confirmed(f.work);if(mode==='work')r.work={...f.work,workerId:randomUUID()};if(mode==='extra')r.applicationId=randomUUID();if(mode==='gza')r.confirmation.assignmentRevision=token('gzs1');if(mode==='gzc')r.confirmation.acceptedContractRevision='native-version-1';f.reply=r;if(mode==='duplicate')f.reply=JSON.stringify(r).replace('{','{"status":"UNKNOWN",');if(['utf8','oversize','gzip','redirect'].includes(mode))f.handler=(_req,res)=>{res.writeHead(mode==='redirect'?302:200,{'content-type':'application/json','cache-control':'no-store',...(mode==='gzip'?{'content-encoding':'gzip'}:{})});res.end(mode==='utf8'?Buffer.from([255]):mode==='oversize'?'x'.repeat(8193):JSON.stringify(r));};await assert.rejects(()=>f.make().lookup(f.work),unavailable);});
});
test('timed-out submit retains original identity and later lookup recovers without resubmission',async t=>{
 const f=await fixture(t);f.settings.overallMs=100;f.handler=()=>{};let settled;const done=new Promise(r=>{settled=r;});f.onSettled=settled;const c=f.make();const start=performance.now();await assert.rejects(()=>c.submit(f.work),unavailable);assert.ok(performance.now()-start<1000);assert.equal(f.requests.length,1);assert.equal(f.requests[0].method,'POST');
 // Slot releases only after socket close and reservation settlement.
 await done;await new Promise(r=>setImmediate(r));f.handler=null;f.reply={work:f.work,status:'PENDING'};assert.deepEqual(await c.lookup(f.work),f.reply);assert.deepEqual(f.requests.map(r=>r.method),['POST','GET']);assert.equal(f.requests[1].url.split('/').at(-1),f.work.operationId);
});
test('network loss is uncertainty, not REJECTED or a synthetic success',async t=>{const f=await fixture(t);f.handler=(_req,res)=>res.destroy();await assert.rejects(()=>f.make().submit(f.work),unavailable);assert.equal(f.requests.length,1);});
test('withheld signing deadline, capacity retention and zero late HTTP dispatch',async t=>{
 const f=await fixture(t);f.settings.overallMs=40;let release,settled;const finished=new Promise(r=>{settled=r;});f.ports.sign=bytes=>new Promise(resolve=>{release=()=>resolve(sign('sha256',bytes,key.privateKey));});f.ports.reserve=async()=>({assertCurrent(){},async settle(){settled();}});const c=f.make();await assert.rejects(()=>c.submit(f.work),unavailable);assert.ok(release);await assert.rejects(()=>c.lookup(f.work),unavailable);assert.equal(f.requests.length,0);release();await finished;await new Promise(r=>setImmediate(r));assert.equal(f.requests.length,0);
});
test('late signer rejection is handled and bad signatures never dispatch',async t=>{
 const f=await fixture(t);f.settings.overallMs=40;let release,settled;const finished=new Promise(r=>{settled=r;}),unhandled=[],listener=e=>unhandled.push(e);process.on('unhandledRejection',listener);t.after(()=>process.removeListener('unhandledRejection',listener));f.ports.sign=()=>new Promise((_r,reject)=>{release=()=>reject(Error('PRIVATE_SENTINEL'));});f.ports.reserve=async()=>({assertCurrent(){},async settle(){settled();}});const c=f.make();await assert.rejects(()=>c.submit(f.work),unavailable);release();await finished;await new Promise(r=>setImmediate(r));assert.deepEqual(unhandled,[]);assert.equal(f.requests.length,0);
 const g=await fixture(t);g.ports.sign=async()=>Buffer.from('bad-signature');await assert.rejects(()=>g.make().submit(g.work),unavailable);assert.equal(g.requests.length,0);
});
for(const mode of ['grant','flag'])test('revocation during response wait withholds late success: '+mode,async t=>{const f=await fixture(t);let deliver,arrived;const ready=new Promise(r=>{arrived=r;});f.handler=(_req,res)=>{deliver=()=>{res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(confirmed(f.work)));};arrived();};const pending=f.make().lookup(f.work);await ready;if(mode==='grant')f.authorized=false;else f.env.CREW_ASSIGNMENT_TRANSPORT_ENABLED='false';deliver();await assert.rejects(()=>pending,unavailable);assert.equal(f.settlements,1);});
test('settlement failure is not retried or capacity released by timeout/restart assumption',async t=>{const f=await fixture(t);let calls=0;f.ports.reserve=async()=>({assertCurrent(){},async settle(){calls++;throw Error('PRIVATE_UNCERTAIN_SETTLEMENT');}});const c=f.make();await assert.rejects(()=>c.lookup(f.work),unavailable);await assert.rejects(()=>c.lookup(f.work),unavailable);assert.equal(calls,1);assert.equal(f.requests.length,1);});
test('concurrent calls cannot overcommit the local slot',async t=>{const f=await fixture(t);let arrived,deliver;const ready=new Promise(r=>{arrived=r;});f.handler=(_req,res)=>{deliver=()=>{res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(confirmed(f.work)));};arrived();};const c=f.make(),pending=c.submit(f.work);await ready;await assert.rejects(()=>c.lookup(f.work),unavailable);assert.equal(f.requests.length,1);deliver();assert.equal((await pending).status,'CONFIRMED');});
test('revocation during withheld reservation settlement blocks final disclosure',async t=>{const f=await fixture(t);let release,arrived;const ready=new Promise(r=>{arrived=r;});f.ports.reserve=async()=>({assertCurrent(){},settle(){arrived();return new Promise(r=>{release=r;});}});const pending=f.make().lookup(f.work);await ready;f.authorized=false;release();await assert.rejects(()=>pending,unavailable);});
test('HTTP fixture exception cannot survive an environment change to development',async t=>{const f=await fixture(t),c=f.make();f.env.NODE_ENV='development';await assert.rejects(()=>c.lookup(f.work),unavailable);assert.equal(f.requests.length,0);});
test('wire compatibility with actual #424 CrewReceiver/verifier and fixture replay/authority',async t=>{
 const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript');
 const ownerRoot=path.resolve(__dirname,'../../contract/src'),cache=new Map();
 // Read-only in-memory transpilation avoids modifying/installing owner services.
 function owner(name){const file=path.resolve(ownerRoot,name+'.ts');assert.ok(file.startsWith(ownerRoot+path.sep));if(cache.has(file))return cache.get(file).exports;const m=new Module(file,module);cache.set(file,m);m.require=name=>name.startsWith('.')?owner(path.relative(ownerRoot,path.resolve(path.dirname(file),name))):require(name);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2024,experimentalDecorators:true}}).outputText,file);return m.exports;}
 const {CrewReceiver}=owner('crew-receiver'),f=await fixture(t),seen=new Set();
 const pool={async query(query,params){assert.ok(query.startsWith('INSERT INTO contract_service_assertion_replay'));if(seen.has(params[1]))throw Object.assign(Error('Synthetic duplicate'),{code:'23505'});seen.add(params[1]);return{rows:[],rowCount:1};}};
 const registration={identity:{issuer:identity,subject:identity,audience,keys:new Map([['fixture-key-1',key.publicKey]])},version:1,actions:['RESOLVE_CREW_OWNER_ASSOCIATION','LOOKUP_CREW_OWNER_ASSOCIATION']};
 const authority={async resolve(identity,target){return{identity,target,registrationVersion:1,grantId:randomUUID(),grantVersion:1,grantIssuer:'fixture-owner',expiresAtMs:Date.now()+20000,work:f.work};},requireCurrent(){}};
 const provisioning={async reserve(){return{check(){},async settle(){}};}},lookup={async lookup(){return confirmed(f.work);}};
 const receiver=new CrewReceiver(pool,registration,authority,provisioning,lookup,300);
 f.handler=(req,res,body)=>{void receiver.handle({method:req.method,url:req.url,rawHeaders:req.rawHeaders,...(body.length?{body}:{})}).then(reply=>{res.writeHead(reply.status,reply.headers);res.end(JSON.stringify(reply.body));});};
 const c=f.make();assert.equal((await c.submit(f.work)).status,'CONFIRMED');assert.equal((await c.lookup(f.work)).status,'CONFIRMED');assert.equal(seen.size,2);
 const bad=create(f.env,{...f.settings,keyId:'unregistered-fixture'},f.ports);await assert.rejects(()=>bad.lookup(f.work),unavailable);
});
test('fresh check at final promise disclosure denies intervening microtask revocation',async t=>{const f=await fixture(t);let settled=false;f.ports.reserve=async()=>({assertCurrent(){},async settle(){settled=true;}});f.ports.requireCurrent=()=>{if(!f.authorized)throw Error('Synthetic revoked');if(settled)queueMicrotask(()=>{f.authorized=false;});};await assert.rejects(()=>f.make().lookup(f.work),unavailable);});
test('monotonic signing sub-deadline rejects late completion even before timer callback',async t=>{const f=await fixture(t),original=performance.now;let clock=1000;performance.now=()=>clock;t.after(()=>{performance.now=original;});f.ports.sign=async bytes=>{clock+=401;return sign('sha256',bytes,key.privateKey);};await assert.rejects(()=>f.make().submit(f.work),unavailable);assert.equal(f.requests.length,0);});
