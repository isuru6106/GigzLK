const assert=require('node:assert/strict'),{test}=require('node:test'),{randomUUID,randomBytes}=require('node:crypto');
const {CrewAssociationStore,newCrewOwnerToken}=require('../dist/crew-associations');
const {crewRevisionToken}=require('../dist/crew-revision-token');
const work=()=>({callerScope:'fixture',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),requesterId:randomUUID(),workerId:randomUUID(),roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:'gzs1.'+randomBytes(32).toString('base64url')});
test('owner token domains are random and cannot reinterpret Application/native integer revisions',()=>{
 for(const kind of ['ASSIGNMENT','CONTRACT']){const all=new Set(Array.from({length:50},()=>newCrewOwnerToken(kind)));assert.equal(all.size,50);for(const token of all)assert.equal(crewRevisionToken(kind,token),token);assert.throws(()=>crewRevisionToken(kind,'1'));}
 assert.throws(()=>newCrewOwnerToken('APPLICATION'));
});
test('association and evidence ports default deny; unknown fields/forged confirmation are invalid',async()=>{
 const pool={async query(){assert.fail('must not reach SQL');},async connect(){assert.fail('must not reach SQL');}};
 const store=new CrewAssociationStore(pool),w=work();await assert.rejects(()=>store.lookup(null,w),e=>e.getStatus()===503);
 assert.throws(()=>store.lookup(null,{...w,admin:true}),e=>e.getStatus()===400);
 assert.throws(()=>store.record(null,{work:w,state:'CONFIRMED'},{}),e=>e.getStatus()===400);
});
test('coarse action permission is independent from resource identifiers and session facts',async()=>{
 const store=new CrewAssociationStore({async query(){assert.fail('no database authority');}},
  {async admit(){return{grantId:randomUUID(),grantVersion:1,issuer:'fixture',subject:'fixture',audience:'fixture:contract',callerScope:'fixture',accountId:randomUUID(),publisherAccountId:randomUUID(),ownerEpoch:randomUUID(),expiresAt:Date.now()+30000,permissions:['WRITE']};},async verifyDecision(){assert.fail('must not verify an unpermitted action');},requireCurrent(){}});
 await assert.rejects(()=>store.lookup('proof',work()),e=>e.getStatus()===403&&e.getResponse().code==='FORBIDDEN');
 const w=work(),command={work:w,shift:{shiftId:w.shiftId,jobId:randomUUID(),jobRevision:1,nativeRevision:1,shiftRevision:w.shiftRevision,ownerEpoch:randomUUID()},applicationId:randomUUID(),applicationRevision:1,offerId:randomUUID(),offerRevision:2};
 await assert.rejects(()=>store.associate('proof',command),e=>e.getStatus()===403,'a writer grant cannot substitute another request actor');
});
test('withheld proof retains admission capacity after deadline until the underlying proof settles',async()=>{
 const pending=[];let calls=0;const source=new CrewAssociationStore({async query(){assert.fail('late proof cannot query');}},
  {admit(){calls++;return new Promise(resolve=>pending.push(resolve));},async verifyDecision(){throw Error();},requireCurrent(){}},undefined,20);
 const results=Array.from({length:4},()=>source.lookup('proof',work()));await Promise.all(results.map(p=>assert.rejects(()=>p,e=>e.getStatus()===503)));
 await assert.rejects(()=>source.lookup('proof',work()),e=>e.getStatus()===503);assert.equal(calls,4);
 for(const resolve of pending.splice(0))resolve(null);await new Promise(r=>setImmediate(r));
 const next=source.lookup('proof',work());pending.pop()(null);await assert.rejects(()=>next,e=>e.getStatus()===503);assert.equal(calls,5);
});
