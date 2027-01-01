// SYNTHETIC providers only. File persistence/restart evidence is not live authority,
// Windows ACL/directory-flush, multi-process CAS or power-loss acceptance evidence.
require('reflect-metadata');
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {fixture}=require('./fixtures/registered-bridge.cjs');
const {openLearningCompositionStorage}=require('../dist/composition-storage');
const {createStoredLearningAdmission}=require('../dist/stored-composition');
const {HttpException}=require('@nestjs/common');
const denied=e=>e.getStatus?.()===503&&assert.deepEqual(e.getResponse(),{code:'AUTH_UNAVAILABLE'})===undefined;
function setup(t,edit=()=>{}){
 const f=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'learning-composition-fixture-')),directory=path.join(root,'journal'),anchor=path.join(root,'fixture-anchor.json');fs.mkdirSync(directory,{mode:0o700});
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));let head=null,unavailable=false,uncertain=false,security=true,publish=true;
 const protection={readCurrent(){if(unavailable)throw Error('PRIVATE_STORAGE');return head;},requireCurrent(h){assert.deepEqual(h,head);},requireStorageSecurity(){if(!security)throw Error('PRIVATE_ACL');},requirePublish(){if(!publish)throw Error('PRIVATE_OPERATOR');},compareAndSwap(old,next){assert.deepEqual(old,head);fs.writeFileSync(anchor,JSON.stringify(next),{mode:0o600});head=next;if(uncertain)throw Error('PRIVATE_LOST_ACK');return true;},syncDirectory(){/* FIXTURE ONLY: no Windows power-loss/directory durability claim. */}};
 const settings={directory,authorityId:f.control.authorityId,restoreEpoch:f.control.restoreEpoch,maxRecords:8,maxOperationMs:1000};
 const state={schemaVersion:1,control:{...f.control},registration:{...f.reg},approval:{state:'APPROVED',reference:'approval:fixture',notBeforeMs:Date.now()-1000,expiresAtMs:Date.now()+60000,issuerRecordId:'fixture-issuer',issuerVersion:1,grantIssuer:'fixture-grant',grantIssuerVersion:1,approvedKids:['old','next']},activation:{state:'REVIEWED',environment:'REVIEWED_NON_PRODUCTION'},custody:{state:'ENABLED',namespaceId:f.binding.admission.namespaceId,bffEpoch:f.binding.bffEpoch},audit:{operationId:randomUUID(),operatorRef:'operator:fixture',reason:'INITIALIZE',previousDigest:null}};
 edit(state);const storage=openLearningCompositionStorage(settings,protection);storage.publish(null,state);
 const env={...f.env,LEARNING_COMPOSITION_STORAGE_ENABLED:'true',LEARNING_COMPOSITION_STORAGE_PROFILE:'LOCAL_REVIEWED_V1'};
 const options={storage,owner:f.owner,bindings:f.bindings,preflightMs:200,maxInFlight:1,maxRetained:8,maxControlAgeMs:30000,requireRegistrationCurrent(s){if(!f.flags.registered||s.approval.issuerRecordId!=='fixture-issuer'||s.approval.issuerVersion!==1||s.approval.grantIssuer!=='fixture-grant'||s.approval.grantIssuerVersion!==1||!s.approval.approvedKids.includes('old')||f.revokedKids.has('old'))throw Error('PRIVATE_REGISTRATION');}};
 return {f,root,directory,anchor,settings,state,storage,protection,env,options,get head(){return head;},set head(v){head=v;},set unavailable(v){unavailable=v;},set uncertain(v){uncertain=v;},set security(v){security=v;},set publish(v){publish=v;},restart(){head=JSON.parse(fs.readFileSync(anchor,'utf8'));return openLearningCompositionStorage(settings,protection);}};
}
const compose=x=>createStoredLearningAdmission(x.env,x.options);
const admit=(b,x,token=x.f.token())=>b.admit(x.f.request(token),x.f.target,new AbortController().signal);
function advance(x,patch={}){return {...x.state,...patch,control:{...x.state.control,revision:x.head.revision+1,...patch.control},audit:{...x.state.audit,operationId:randomUUID(),reason:'REFRESH',previousDigest:x.head.digest}};}
test('False/missing/disabled/production config denies before storage access; normal startup stays disconnected',()=>{
 const f=fixture();for(const domain of [undefined,'False','false','TRUE'])assert.throws(()=>createStoredLearningAdmission({...f.env,DOMAIN_ATTACHMENT_READY:domain},{storage:{capture(){assert.fail('storage accessed');}}}),denied);
 assert.throws(()=>createStoredLearningAdmission(f.env),denied);
 for(const file of ['main.ts','learning.module.ts'])assert.ok(!fs.readFileSync(path.join(__dirname,'../src',file),'utf8').includes('stored-composition'));
});
test('immutable token-free journal survives restart and composes existing registered bridge',async t=>{
 const x=setup(t);x.options.storage=x.restart();const b=compose(x),result=await admit(b,x);assert.equal(result.learnerId,x.f.learnerId);assert.equal(x.f.flags.consumeCalls,1);assert.equal(x.f.flags.custodyCalls,1);
 const bytes=fs.readFileSync(path.join(x.directory,x.head.digest+'.json'),'utf8');assert.ok(!bytes.includes('SYNTHETIC_SERVER_ONLY'));assert.ok(!bytes.includes('accessToken'));assert.ok(Object.isFrozen(x.storage.capture().state.approval));
});
for(const mode of ['missing','stale','mismatched','unavailable','corrupt','security'])test('storage fails closed: '+mode,t=>{
 const x=setup(t);if(mode==='missing')x.head=null;if(mode==='stale')x.head={...x.head,revision:0};if(mode==='mismatched')x.head={...x.head,restoreEpoch:randomUUID()};if(mode==='unavailable')x.unavailable=true;if(mode==='security')x.security=false;if(mode==='corrupt')fs.writeFileSync(path.join(x.directory,x.head.digest+'.json'),'PRIVATE_CORRUPTION');assert.throws(()=>compose(x),denied);
});
for(const mode of ['PENDING','REVOKED','expired','disabled','fenced','future','revoked-control','issuer','kid'])test('unapproved control/registration denies: '+mode,t=>{
 const x=setup(t,s=>{if(['PENDING','REVOKED'].includes(mode))s.approval.state=mode;if(mode==='expired'){s.approval.notBeforeMs=1;s.approval.expiresAtMs=2;}if(mode==='disabled')s.activation.state='DISABLED';if(mode==='fenced')s.custody.state='FENCED';if(mode==='future'){s.control.issuedAt+=10000;s.control.expiresAt+=10000;}if(mode==='revoked-control')s.control.state='REVOKED';if(mode==='issuer')s.approval.issuerVersion=2;});if(mode==='kid')x.f.revokedKids.add('old');assert.throws(()=>compose(x),denied);assert.equal(x.f.flags.consumeCalls,0);
});
test('publication invalidates captured capabilities; restored old journal cannot self-approve',t=>{
 const x=setup(t),cap=x.storage.capture(),old=x.head;const next=advance(x);x.storage.publish(old,next);assert.throws(()=>cap.assertCurrent(),denied);fs.unlinkSync(path.join(x.directory,x.head.digest+'.json'));assert.throws(()=>x.restart().capture(),denied);
});
test('revoked control persists across restart and cannot be reactivated under same epoch',t=>{
 const x=setup(t),next=advance(x,{control:{state:'REVOKED'}});x.storage.publish(x.head,next);assert.throws(()=>x.restart().capture(),denied);assert.throws(()=>x.storage.publish(x.head,advance(x)),denied);
});
test('uncertain CAS retains immutable generation, quarantines writer and reconciles exact original head on restart',t=>{
 const x=setup(t),old=x.head;x.uncertain=true;assert.throws(()=>x.storage.publish(old,advance(x)),denied);assert.equal(fs.readdirSync(x.directory).length,2);assert.throws(()=>x.storage.capture(),denied);assert.equal(x.restart().capture().head.revision,2);
});
test('strict shape, monotonic revision, operator checks and record capacity reject before replacement',t=>{
 const x=setup(t);assert.throws(()=>x.storage.publish(x.head,{...advance(x),accessToken:'SECRET_SENTINEL'}),denied);assert.throws(()=>x.storage.publish(x.head,{...advance(x),control:{...x.state.control,revision:9}}),denied);x.publish=false;assert.throws(()=>x.storage.publish(x.head,advance(x)),denied);assert.equal(fs.readdirSync(x.directory).length,1);
 const limited=openLearningCompositionStorage({...x.settings,maxRecords:1},x.protection);x.publish=true;assert.throws(()=>limited.publish(x.head,advance(x)),denied);
});
test('coarse 403/concealed 404/trusted native 401 preserved; arbitrary provider 401 masked',async t=>{
 for(const [mode,status,code] of [['DENIED',403,'FORBIDDEN'],['FOREIGN',404,'NOT_FOUND'],['SESSION',401,'SESSION_INVALID']]){const x=setup(t);if(mode==='SESSION')x.f.flags.session=false;else x.f.flags.resource=mode;await assert.rejects(()=>admit(compose(x),x),e=>e.getStatus()===status&&e.getResponse().code===code);}
 const x=setup(t);x.f.bindings.consumeInvocation=async()=>{throw new HttpException({code:'SESSION_INVALID',secret:'PRIVATE'},401);};await assert.rejects(()=>admit(compose(x),x),denied);
});
test('wrong audience/unknown kid and cross-namespace association deny without custody',async t=>{
 for(const mode of ['audience','kid','namespace']){const x=setup(t);if(mode==='audience')x.f.flags.descriptor={registration:{...x.f.reg,audience:'foreign'},invocation:{issuer:x.f.reg.issuer,jti:'a'.repeat(32),issuedAt:1,expiresAt:2}};if(mode==='namespace')x.f.binding.admission.namespaceId=randomUUID();await assert.rejects(()=>admit(compose(x),x,x.f.token(mode==='kid'?'unknown':'old')),denied);assert.equal(x.f.flags.custodyCalls,0);}
});
test('withheld custody completion after independent withdrawal cannot disclose',async t=>{
 const x=setup(t);let resume;x.f.flags.holdCustody=new Promise(r=>resume=r);const b=compose(x),pending=admit(b,x);while(x.f.flags.custodyCalls===0)await new Promise(r=>setImmediate(r));x.unavailable=true;resume();await assert.rejects(()=>pending,denied);
});
test('deadline holds capacity until original work settles; late failure cannot dispatch custody',async t=>{
 const x=setup(t);x.options.preflightMs=25;let reject;x.f.flags.holdConsume=new Promise((_,r)=>reject=r);const b=compose(x);await assert.rejects(()=>admit(b,x),denied);await assert.rejects(()=>admit(b,x),denied);assert.equal(x.f.flags.consumeCalls,1);reject(Error('PRIVATE_LATE'));await new Promise(r=>setImmediate(r));assert.equal(x.f.flags.custodyCalls,0);
});
test('production/profile-only startup and unconfigured storage cannot compose',t=>{
 const x=setup(t);assert.throws(()=>createStoredLearningAdmission({...x.env,NODE_ENV:'production'},x.options),denied);assert.throws(()=>createStoredLearningAdmission(x.env,{...x.options,storage:undefined}),denied);assert.throws(()=>createStoredLearningAdmission({...x.env,LEARNING_COMPOSITION_STORAGE_ENABLED:undefined},x.options),denied);
});
test('registration withdrawal and domain off latch invalidate final disclosure',async t=>{
 const x=setup(t),b=compose(x),source=await admit(b,x);const {accessToken,...rest}=source;assert.equal(accessToken,'SYNTHETIC_SERVER_ONLY');const evidence={...rest,sessionExpiresAt:x.f.control.issuedAt+60000};b.requireCurrent(evidence,'DISCLOSE');x.f.flags.registered=false;assert.throws(()=>b.requireCurrent(evidence,'DISCLOSE'),denied);
 const y=setup(t),other=compose(y);y.env.DOMAIN_ATTACHMENT_READY='False';assert.throws(()=>other.assertCurrent(),denied);y.env.DOMAIN_ATTACHMENT_READY='True';assert.throws(()=>other.assertCurrent(),denied);
});
test('async local registration/anchor callbacks are rejected with no unhandled failure',async t=>{
 const x=setup(t);x.options.requireRegistrationCurrent=()=>Promise.reject(Error('PRIVATE_ASYNC'));assert.throws(()=>compose(x),denied);await new Promise(r=>setImmediate(r));const y=setup(t);y.protection.readCurrent=()=>Promise.reject(Error('PRIVATE_ANCHOR'));const reopened=openLearningCompositionStorage(y.settings,y.protection);assert.throws(()=>reopened.capture(),denied);await new Promise(r=>setImmediate(r));
});
test('expired control, strict malformed settings and forged capture cannot grant authority',t=>{
 const x=setup(t,s=>{s.control.issuedAt=1;s.control.expiresAt=2;});assert.throws(()=>compose(x),denied);assert.throws(()=>openLearningCompositionStorage({},x.protection),denied);assert.throws(()=>createStoredLearningAdmission(x.env,{...x.options,storage:{capture(){return{state:x.state,head:x.head,assertCurrent(){}};}}}),denied);
});
