const assert=require('node:assert/strict'),{test}=require('node:test');
const {randomUUID,randomBytes,generateKeyPairSync,sign}=require('node:crypto');
const {HttpException}=require('@nestjs/common');
const {CrewReceiver,CREW_RECEIVER_IDENTITY:issuer,CREW_CONTRACT_AUDIENCE:audience}=require('../dist/crew-receiver');
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
function work(){return{callerScope:'review:crew',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),requesterId:randomUUID(),workerId:randomUUID(),roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:'gzs1.'+randomBytes(32).toString('base64url')};}
function token(key=pair.privateKey,changes={},kid='old'){const now=Math.floor(Date.now()/1000),enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');const s=enc({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid})+'.'+enc({iss:issuer,sub:issuer,aud:audience,iat:now,exp:now+30,jti:randomBytes(16).toString('hex'),...changes});return s+'.'+sign('sha256',Buffer.from(s),key).toString('base64url');}
function fixture({timeout=3000}={}){
 const w=work(),seen=new Set();let calls=0,settlements=0,reservations=0,history=true,registered=true,hold,release;
 const pool={async query(_sql,values){if(seen.has(values[1]))throw Object.assign(Error('private duplicate'),{code:'23505'});seen.add(values[1]);return{rows:[]};}};
 const registration={identity:{issuer,subject:issuer,audience,keys:new Map([['old',pair.publicKey]])},version:1,actions:['RESOLVE_CREW_OWNER_ASSOCIATION','LOOKUP_CREW_OWNER_ASSOCIATION']};
 const authority={async resolve(identity,target){if(!history)throw new HttpException({code:'FORBIDDEN'},403);return{identity,target,registrationVersion:1,grantId:randomUUID(),grantVersion:1,grantIssuer:'fixture-owner',expiresAtMs:Date.now()+10000,work:w};},requireCurrent(){if(!registered)throw Error('private revoked registration');}};
 const provisioning={async reserve(){reservations++;return{check(){if(!registered)throw Error('private restore denial');},async settle(){settlements++;}};}};
 const lookup={async lookup(_proof,value){calls++;if(hold)await hold;return{work:value,status:'PENDING'};}};
 const make=(config=registration)=>new CrewReceiver(pool,config,authority,provisioning,lookup,timeout);
 const request=(value=token(),post=false)=>({method:post?'POST':'GET',url:'/internal/v1/contracts/crew/operations/'+w.operationId+(post?'/resolve':''),rawHeaders:['Authorization','Bearer '+value,...(post?['Content-Type','application/json','Idempotency-Key',w.operationId]:[])],...(post?{body:Buffer.from(JSON.stringify(w))}:{})});
 return{w,pool,registration,authority,provisioning,lookup,make,request,get calls(){return calls;},get settlements(){return settlements;},get reservations(){return reservations;},set history(v){history=v;},set registered(v){registered=v;},withhold(){hold=new Promise(r=>{release=r;});},release(){release();}};
}
test('unmounted/unconfigured receiver remains denied without consuming proof or owner SQL',async()=>{
 const f=fixture();assert.equal((await new CrewReceiver(f.pool).handle(f.request())).status,503);assert.equal(f.calls,0);
 assert.throws(()=>f.make({...f.registration,identity:{...f.registration.identity,audience:'urn:gigzlk:local:auth'}}));
 assert.throws(()=>f.make({...f.registration,actions:['READ_ASSIGNMENT_MEMBERSHIP']}));
});
test('exact resolve reads existing owner outcome; lookup has no writer capability or browser header authority',async()=>{
 const f=fixture(),receiver=f.make();assert.equal((await receiver.handle(f.request(token(),true))).status,200);assert.equal((await receiver.handle(f.request())).status,200);
 const spoof=f.request();spoof.rawHeaders=['X-Account-Id',f.w.requesterId,'X-Role','PUBLISHER'];const denied=await receiver.handle(spoof);assert.deepEqual(denied.body,{code:'DOMAIN_UNAVAILABLE'});assert.equal(denied.status,503);assert.equal(f.calls,2);
});
test('separate audience, short lifetime, malformed/duplicate proof and replay never yield user 401',async()=>{
 const f=fixture(),receiver=f.make();for(const claims of [{aud:'urn:gigzlk:local:auth'},{sub:'crew-dispatch'},{exp:Math.floor(Date.now()/1000)+60},{iat:Math.floor(Date.now()/1000)+2},{exp:Math.floor(Date.now()/1000)-20}])assert.equal((await receiver.handle(f.request(token(pair.privateKey,claims)))).status,503);
 const t=token();assert.equal((await receiver.handle(f.request(t))).status,200);assert.equal((await receiver.handle(f.request(t))).status,503);
 const r=f.request();r.rawHeaders.push('authorization','Bearer '+token());assert.equal((await receiver.handle(r)).status,503);
});
test('coarse missing permission is 403; exact foreign/missing is concealed 404, no provider details',async()=>{
 const f=fixture(),receiver=f.make();f.history=false;assert.deepEqual((await receiver.handle(f.request())).body,{code:'FORBIDDEN'});assert.equal((await receiver.handle(f.request())).status,403);
 f.history=true;f.lookup.lookup=async()=>{throw new HttpException({code:'NOT_FOUND',privateAccount:'must not leak'},404);};assert.deepEqual(await receiver.handle(f.request()),{status:404,headers:{'cache-control':'no-store','content-type':'application/json'},body:{code:'NOT_FOUND'}});
 for(const code of ['SERVICE_AUTH_INVALID','SERVICE_ACCESS_DENIED','raw-upstream']){f.lookup.lookup=async()=>{throw new HttpException({code,secret:'never'},401);};assert.equal((await receiver.handle(f.request())).status,503);}
 f.lookup.lookup=async()=>{throw new HttpException({code:'SESSION_INVALID'},401);};assert.equal((await receiver.handle(f.request())).status,401);
});
test('strict raw body rejects duplicate/unknown keys, path/body/key mismatch and GET body/query',async()=>{
 const f=fixture(),receiver=f.make();const cases=[];
 const duplicate=f.request(token(),true);duplicate.body=Buffer.from(JSON.stringify(f.w).replace('{','{"operationId":"'+f.w.operationId+'",'));cases.push(duplicate);
 const extra=f.request(token(),true);extra.body=Buffer.from(JSON.stringify({...f.w,role:'ADMIN'}));cases.push(extra);
 const wrong=f.request(token(),true);wrong.rawHeaders[5]=randomUUID();cases.push(wrong);
 const body=f.request();body.body=Buffer.from('{}');cases.push(body);const query=f.request();query.url+='?account=other';cases.push(query);
 for(const request of cases)assert.equal((await receiver.handle(request)).status,400);assert.equal(f.calls,0);
});
test('current registration withdrawal and post-settlement disclosure barrier withhold success',async()=>{
 const f=fixture();f.provisioning.reserve=async()=>({check(){},async settle(){f.registered=false;}});const receiver=f.make();assert.equal((await receiver.handle(f.request())).status,503);
 const g=fixture();g.withhold();const pending=g.make().handle(g.request());while(!g.calls)await new Promise(r=>setImmediate(r));g.registered=false;g.release();assert.equal((await pending).status,503);assert.equal(g.settlements,1);
});
test('deadline retains receiver capacity until withheld owner work settles; no late success or unhandled error',async()=>{
 const f=fixture({timeout:35}),receiver=f.make();f.withhold();const start=performance.now();assert.equal((await receiver.handle(f.request())).status,503);assert.ok(performance.now()-start<500);assert.equal(f.calls,1);assert.equal(f.settlements,0);
 assert.equal((await receiver.handle(f.request())).status,503);assert.equal(f.calls,1);f.release();await new Promise(r=>setTimeout(r,10));assert.equal(f.settlements,1);
});
test('quota/restore reservation denial happens before proof INSERT; async current checks grant nothing',async()=>{
 const f=fixture();let inserts=0;f.pool.query=async()=>{inserts++;return{rows:[]};};f.provisioning.reserve=async()=>{throw Error('quota exhausted');};
 assert.equal((await f.make().handle(f.request())).status,503);assert.equal(inserts,0);
 const g=fixture();g.authority.requireCurrent=async()=>{};assert.equal((await g.make().handle(g.request())).status,503);assert.equal(g.calls,0);
});
test('privilege audit acquisition deadline rejects promptly and safely releases late connections',async()=>{
 const {verifyCrewQueryPrivileges}=require('../dist/crew-provisioning');
 for(const mode of ['resolve','reject']){
  let finish,release=0,queries=0;const gate=new Promise((resolve,reject)=>{finish=mode==='resolve'?resolve:reject;});
  const start=performance.now();await assert.rejects(()=>verifyCrewQueryPrivileges({connect:()=>gate},'LOOKUP',randomUUID(),()=>{},20),e=>e.getStatus()===503);assert.ok(performance.now()-start<500);
  if(mode==='resolve')finish({async query(){queries++;return{rows:[]};},release(){release++;}});else finish(Error('private late pool rejection'));
  await new Promise(r=>setImmediate(r));assert.equal(queries,0);assert.equal(release,mode==='resolve'?1:0);
 }
});
