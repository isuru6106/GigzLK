// Synthetic attachment ports only; not live Auth/service-policy acceptance.
require('reflect-metadata');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {runtimeBoundary}=require('../dist/runtime-boundary');
const {createReviewedLearningComposition:compose}=require('../dist/reviewed-composition');
const settings={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
function fixture(){
 let active=true; const seen=[];
 const http={async authenticate(request){await Promise.resolve(); return Object.freeze({actor:request.actor});}};
 const requirePermission=async(proof,action,resource)=>{seen.push([proof.actor,action,resource]);};
 const identity=async proof=>({callerScope:'synthetic:'+proof.actor,learnerId:proof.actor});
 const ports={http,assertCurrent(){if(!active)throw Error('Synthetic revoked registration');},
 catalog:{async callerScope(p){return 'synthetic:'+p.actor;},require:requirePermission},learner:{resolve:identity,require:requirePermission},storage:{async put(){return 'synthetic-version';},async get(){return Buffer.alloc(0);}}};
 return {ports,seen,revoke(){active=false;}};
}
test('omitted/malformed/production profiles cannot attach accepting ports',()=>{
 assert.equal(runtimeBoundary({}).profile,'DISABLED');
 for(const env of [{},{...settings,NODE_ENV:'production'},{...settings,LEARNING_RUNTIME_PROFILE:'true'}])assert.throws(()=>compose(env,fixture().ports));
 assert.throws(()=>compose(settings,{}));
 const f=fixture();f.ports.assertCurrent=async()=>{};assert.throws(()=>compose(settings,f.ports));
});
test('opaque proofs are invocation-local and foreign proofs cannot be replayed across compositions',async()=>{
 const f=fixture(),c=compose(settings,f.ports),a=randomUUID(),b=randomUUID();
 const [pa,pb]=await Promise.all([c.http.authenticate({actor:a}),c.http.authenticate({actor:b})]);
 assert.notEqual(pa,pb);assert.ok(Object.isFrozen(pa));
 const authority=c.learner;
 assert.equal((await authority.resolve(pa)).learnerId,a);
 assert.equal((await authority.resolve(pb)).learnerId,b);
 await authority.require(pa,'START_ASSESSMENT',a,a,{});
 assert.equal(f.seen[0][0],a);
 await assert.rejects(()=>compose(settings,fixture().ports).learner.resolve(pa));
 await assert.rejects(()=>authority.resolve({actor:a}));
 f.revoke();await assert.rejects(()=>authority.resolve(pa));
});
test('withheld late admission cannot mint a proof',async()=>{
 const f=fixture();f.ports.http.authenticate=async()=>{f.revoke();return {actor:randomUUID()};};
 const c=compose(settings,f.ports);await assert.rejects(()=>c.http.authenticate({}));
});
test('explicit module composition supplies all existing domain authorities; defaults stay denied',async()=>{
 const {LearningModule}=require('../dist/learning.module');const {HttpAuthority}=require('../dist/http-boundary');
 const f=fixture(),c=compose(settings,f.ports),pool={};
 assert.equal(LearningModule.withPool(pool,c).providers.find(p=>p.provide===HttpAuthority).useValue,c.http);
 assert.ok(LearningModule.withPool(pool).providers.includes(HttpAuthority));
 await assert.rejects(()=>new HttpAuthority().authenticate({}));
});

test('resolved identity changes cannot rebind an admitted invocation',async()=>{
 const f=fixture(); let changed=false; const original=f.ports.learner.resolve;
 f.ports.learner.resolve=async p=>{const result=await original(p);return changed?{...result,callerScope:'synthetic-other'}:result;};
 const c=compose(settings,f.ports),proof=await c.http.authenticate({actor:randomUUID()});
 assert.ok(Object.isFrozen(c.learner));
 await c.learner.resolve(proof);changed=true;
 await assert.rejects(()=>c.learner.resolve(proof));
});
