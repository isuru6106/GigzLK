// Synthetic attachment ports only; not live Auth/service-policy acceptance.
require('reflect-metadata');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {runtimeBoundary}=require('../dist/runtime-boundary');
const {createReviewedCrewComposition:compose}=require('../dist/reviewed-composition');
const settings={NODE_ENV:'test',CREW_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
function fixture(){
 let active=true; const seen=[];
 const http={async authenticate(request){await Promise.resolve(); return Object.freeze({actor:request.actor});}};
 const requirePermission=async(proof,action,resource)=>{seen.push([proof.actor,action,resource]);};
 const identity=async proof=>({callerScope:'synthetic:'+proof.actor,accountId:proof.actor});
 const ports={http,assertCurrent(){if(!active)throw Error('Synthetic revoked registration');},
 authority:{resolve:identity,require:requirePermission}};
 return {ports,seen,revoke(){active=false;}};
}
test('omitted/malformed/production profiles cannot attach accepting ports',()=>{
 assert.equal(runtimeBoundary({}).profile,'DISABLED');
 for(const env of [{},{...settings,NODE_ENV:'production'},{...settings,CREW_RUNTIME_PROFILE:'true'}])assert.throws(()=>compose(env,fixture().ports));
 assert.throws(()=>compose(settings,{}));
 const f=fixture();f.ports.assertCurrent=async()=>{};assert.throws(()=>compose(settings,f.ports));
});
test('opaque proofs are invocation-local and foreign proofs cannot be replayed across compositions',async()=>{
 const f=fixture(),c=compose(settings,f.ports),a=randomUUID(),b=randomUUID();
 const [pa,pb]=await Promise.all([c.http.authenticate({actor:a}),c.http.authenticate({actor:b})]);
 assert.notEqual(pa,pb);assert.ok(Object.isFrozen(pa));
 const authority=c.authority;
 assert.equal((await authority.resolve(pa)).accountId,a);
 assert.equal((await authority.resolve(pb)).accountId,b);
 await authority.require(pa,'READ_CREW',a,{});
 assert.equal(f.seen[0][0],a);
 await assert.rejects(()=>compose(settings,fixture().ports).authority.resolve(pa));
 await assert.rejects(()=>authority.resolve({actor:a}));
 f.revoke();await assert.rejects(()=>authority.resolve(pa));
});
test('withheld late admission cannot mint a proof',async()=>{
 const f=fixture();f.ports.http.authenticate=async()=>{f.revoke();return {actor:randomUUID()};};
 const c=compose(settings,f.ports);await assert.rejects(()=>c.http.authenticate({}));
});
test('read composition cannot grant staffing or assignment mutations',async()=>{
 const f=fixture(),c=compose(settings,f.ports),p=await c.http.authenticate({actor:randomUUID()});
 for(const action of ['ATTEMPT','ATTEMPT_CREW','CREATE','ACCEPT','PREPARE_ASSIGNMENT','DISPATCH_ASSIGNMENT','RECORD_ASSIGNMENT_OUTCOME'])
   await assert.rejects(()=>c.authority.require(p,action,randomUUID(),{}),e=>e.getStatus()===403);
 assert.equal(f.seen.length,0);
 const {CrewModule}=require('../dist/crew.module'),{CrewAssignments}=require('../dist/assignments');
 const assignments=CrewModule.withPool({},c).providers.find(p=>p.provide===CrewAssignments).useFactory();
 await assert.rejects(()=>assignments.prepare(p,randomUUID(),randomUUID(),1));
});

test('resolved identity changes cannot rebind an admitted invocation',async()=>{
 const f=fixture(); let changed=false; const original=f.ports.authority.resolve;
 f.ports.authority.resolve=async p=>{const result=await original(p);return changed?{...result,callerScope:'synthetic-other'}:result;};
 const c=compose(settings,f.ports),proof=await c.http.authenticate({actor:randomUUID()});
 assert.ok(Object.isFrozen(c.authority));
 await c.authority.resolve(proof);changed=true;
 await assert.rejects(()=>c.authority.resolve(proof));
});
