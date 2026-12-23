require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {assignmentWorkSchema,assignmentOutcomeSchema,exactAssignmentJson,parseAssignmentOutcome,boundedAssignmentCall,verifyAssignmentBody}=require('../dist/assignment-contract');
const work=()=>({callerScope:'fixture',operationId:randomUUID(),requestId:randomUUID(),invitationId:randomUUID(),requesterId:randomUUID(),workerId:randomUUID(),roleId:randomUUID(),shiftId:randomUUID(),shiftRevision:'opaque-v1'});
const receipt=()=>({assignmentId:randomUUID(),contractId:randomUUID(),assignmentRevision:'assignment-v2',acceptedContractRevision:'contract-v4'});
test('strict internal work/outcome schema and exact immutable echoes',async t=>{
 const w=work(),value={work:w,status:'CONFIRMED',confirmation:receipt()};
 assert.deepEqual(parseAssignmentOutcome(Buffer.from(JSON.stringify(value)),w),value);
 for(const key of Object.keys(w))await t.test('bind '+key,()=>{const changed={...w,[key]:['callerScope','shiftRevision'].includes(key)?'other':randomUUID()};assert.throws(()=>parseAssignmentOutcome(Buffer.from(JSON.stringify({...value,work:changed})),w),e=>e.getStatus()===503);});
 for(const malformed of [{...w,unknown:true},{...w,workerId:'bad'},{...w,shiftRevision:1},{...w,shiftRevision:' 1'},Object.fromEntries(Object.entries(w).filter(([k])=>k!=='roleId'))])assert.equal(assignmentWorkSchema.safeParse(malformed).success,false);
 for(const malformed of [{...value,extra:1},{...value,confirmation:{...value.confirmation,workerId:w.workerId}},{work:w,status:'ACCEPTED'},{work:w,status:'PENDING',confirmation:receipt()},{...value,confirmation:{...receipt(),assignmentRevision:1}}])assert.equal(assignmentOutcomeSchema.safeParse(malformed).success,false);
});
test('duplicate JSON keys, malformed UTF8 and oversized responses fail with fixed codes',()=>{
 const w=work(),text=JSON.stringify({work:w,status:'CONFIRMED',confirmation:receipt()});
 for(const bytes of [Buffer.from(text.replace('"CONFIRMED"','"UNKNOWN","status":"CONFIRMED"')),Buffer.from(text.replace('"workerId":','"roleId":"fake","workerId":')),Buffer.from('{'),Buffer.from([0xff]),Buffer.alloc(8193,32)])assert.throws(()=>parseAssignmentOutcome(bytes,w),e=>e.getStatus()===503&&e.getResponse().code==='ASSIGNMENT_UNAVAILABLE');
 assert.throws(()=>exactAssignmentJson(Buffer.from('{"requestId":"a","requestId":"b"}')),e=>e.getStatus()===400);
});
test('bounded work consumes late failures and cannot turn timeout into a receipt',async t=>{
 for(const result of ['resolve','reject'])await t.test(result,async()=>{let resolve,reject,signal;const unhandled=[],observe=e=>unhandled.push(e);process.on('unhandledRejection',observe);let watchdog;
 try{const pending=boundedAssignmentCall(s=>{signal=s;return new Promise((a,b)=>{resolve=a;reject=b;});},20);const guard=new Promise((_,fail)=>{watchdog=setTimeout(()=>fail(Error('Timeout exceeded')),500);});await assert.rejects(()=>Promise.race([pending,guard]),e=>e.getStatus?.()===503);assert.equal(signal.aborted,true);if(result==='resolve')resolve({status:'CONFIRMED'});else reject(Error('private provider detail'));await new Promise(r=>setImmediate(r));assert.deepEqual(unhandled,[]);}finally{clearTimeout(watchdog);process.removeListener('unhandledRejection',observe);}});
});
test('actual assignment body parser rejects duplicate/extra identities before storage',async()=>{
 const {NestFactory}=require('@nestjs/core'),{CrewModule}=require('../dist/crew.module'),{DomainErrors}=require('../dist/http-boundary');let calls=0;
 const app=await NestFactory.create(CrewModule.withPool({connect(){calls++;throw Error('Unexpected storage');}}),{logger:false,bodyParser:false});app.useBodyParser('json',{limit:'2mb',verify:verifyAssignmentBody});app.useGlobalFilters(new DomainErrors());await app.listen(0,'127.0.0.1');
 try{for(const path of ['/api/v1/crew/assignments','/api/v1/crew/assignments/'+randomUUID()+'/reconcile']){const response=await fetch((await app.getUrl())+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{"requestId":"a","requestId":"b"}'});assert.equal(response.status,400);assert.equal((await response.json()).code,'INVALID_REQUEST');}assert.equal(calls,0);}finally{await app.close();}
});
