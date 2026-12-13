// Candidate wire/transport fixtures. NOT composed real Contract/Auth acceptance.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { createServer } = require('node:http');
const base = resolve(__dirname, '../..');
const ids = ['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];
const selected = process.env.MEMBER3_CONTRACT_SERVICE;
if (selected && !['payment','chat','notification'].includes(selected)) throw Error('Unknown service selection');
for (const service of selected ? [selected] : ['payment','chat','notification']) {
  const dist = resolve(base, 'services', service, 'dist', service === 'chat' ? '' : 'src');
  const { CandidateContractRead, ContractReadUnavailable } = require(resolve(dist,'candidate-contract-read.js'));
  const { CandidateCompletionContextClient } = service === 'payment' ? require(resolve(dist,'payments/candidate-completion-context.js')) : {};
  const { CandidateMembershipContextClient } = service !== 'payment' ? require(resolve(dist,'candidate-membership-context.js')) : {};
  function fixture(overrides={}) {
    let active=true, calls=0, signed=0;
    const action=service==='payment'?'READ_COMPLETION_EVIDENCE':'READ_ASSIGNMENT_MEMBERSHIP';
    const binding={issuer:'urn:synthetic:'+service,subject:'urn:synthetic:'+service,audience:'urn:synthetic:contract',registrationRevision:'synthetic-v1',
      accountId:ids[0],assignmentId:ids[2],contractRevision:1,action,method:'GET',path:`/internal/contracts/assignments/${ids[2]}/${service==='payment'?'completion-evidence':'membership'}`};
    const field=service==='chat'?'participantAccountIds':'recipientAccountIds';
    const value=service==='payment'?{assignmentId:ids[2],contractRevision:1,status:'APPROVED',submissionId:ids[1],submissionRevision:2,approvalId:ids[3]}:
      {assignmentId:ids[2],contractRevision:1,fields:{eligible:true,[field]:[ids[0],ids[1]]}};
    const ports={current(b){assert.equal(b.issuer,binding.issuer);assert.equal(b.audience,binding.audience);assert.equal(b.subject,binding.subject);assert.equal(b.registrationRevision,binding.registrationRevision);assert.equal(b.accountId,ids[0]);assert.ok(Object.isFrozen(b));if(!active)throw Error('Revoked');},
      async assertion(b){signed++;assert.equal(b.action,action);return 'synthetic.fresh.proof';},...overrides};
    const reads=new CandidateContractRead({profile:'REVIEWED_NON_PRODUCTION',environment:'test',origin:'http://127.0.0.1:12345'},ports);
    const client=service==='payment'?new CandidateCompletionContextClient(reads):new CandidateMembershipContextClient(reads);
    const run=(b=binding)=>service==='payment'?client.lookup(b,{submissionId:ids[1],submissionRevision:2,approvalId:ids[3]}):client.lookup(b,{workerAccountId:ids[0],publisherAccountId:ids[1]});
    return {binding,value,run,reads,ports,field,revoke(){active=false;},get signed(){return signed;},fetch:async(url,options)=>{calls++;assert.equal(url,'http://127.0.0.1:12345'+binding.path);assert.equal(options.redirect,'error');assert.equal(options.method,'GET');assert.equal(options.headers['X-Contract-Revision'],'1');return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});},get calls(){return calls;}};
  }
  test(`${service}: candidate construction never replaces default domain authority`,async()=>{
    const {runtimeBoundary}=require(resolve(dist,'runtime-boundary.js'));
    assert.equal(runtimeBoundary({}).acceptingAuthorityInstalled,false);
    assert.equal(runtimeBoundary({NODE_ENV:'test',[service.toUpperCase()+'_RUNTIME_PROFILE']:'REVIEWED_NON_PRODUCTION'}).acceptingAuthorityInstalled,false);
    if(service==='payment'){
      const {PaymentCompletionClient}=require(resolve(dist,'payments/payment-access.clients.js'));
      const {PaymentMutationAuthority}=require(resolve(dist,'payments/completion-evidence.js'));
      await assert.rejects(()=>new PaymentCompletionClient().lookupEvidence(ids[2]));
      await assert.rejects(()=>new PaymentMutationAuthority().check({},ids[0],'RELEASE'));
    }else if(service==='chat'){
      const {UnavailableChatAuthority}=require(resolve(dist,'chat.js'));await assert.rejects(()=>new UnavailableChatAuthority().verify());
    }else{
      const {RecipientInboxAuthority}=require(resolve(dist,'recipient-inbox.js'));await assert.rejects(()=>new RecipientInboxAuthority().admit({},'EVENT'));
    }
  });
  test(`${service}: exact candidate wire projection; immutable original binding and no automatic retry`,async t=>{
    const f=fixture();t.mock.method(globalThis,'fetch',f.fetch);const result=await f.run();assert.ok(Object.isFrozen(result));assert.equal(f.calls,1);assert.equal(f.signed,1);
    await f.run();assert.equal(f.signed,2);assert.equal(f.calls,2); // fresh signer invocation each explicit attempt
  });
  test(`${service}: changed caller/audience/registration is rejected by captured local authority before signing`,async t=>{
    const f=fixture();t.mock.method(globalThis,'fetch',f.fetch);
    for(const changed of [{issuer:'urn:synthetic:foreign'},{subject:'urn:synthetic:foreign'},{audience:'urn:synthetic:auth'},{registrationRevision:'superseded'}])
      await assert.rejects(()=>f.run({...f.binding,...changed}),ContractReadUnavailable);
    assert.equal(f.signed,0);assert.equal(f.calls,0);
  });
  test(`${service}: timeout also bounds fetch and body readers that ignore abort`,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});const f=fixture();
    t.mock.method(globalThis,'fetch',()=>new Promise(()=>{}));
    let pending=f.run();let denied=assert.rejects(pending,ContractReadUnavailable);t.mock.timers.tick(5000);await denied;t.mock.restoreAll();
    t.mock.method(globalThis,'fetch',async()=>({status:200,headers:new Headers({'content-type':'application/json','cache-control':'no-store'}),body:{getReader(){return {read:()=>new Promise(()=>{}),releaseLock(){}};}}}));
    pending=f.run();denied=assert.rejects(pending,ContractReadUnavailable);t.mock.timers.tick(5000);await denied;
  });  test(`${service}: monotonic deadline prevents late synchronous authority dispatch`,async t=>{
    let now=0,checks=0;t.mock.method(performance,'now',()=>now);
    const f=fixture({current(){checks++;if(checks===2)now=5001;}});t.mock.method(globalThis,'fetch',f.fetch);
    await assert.rejects(()=>f.run(),ContractReadUnavailable);assert.equal(f.signed,1);assert.equal(f.calls,0);
  });
  test(`${service}: deferred signing revocation prevents HTTP dispatch`,async t=>{
    let release,entered;const ready=new Promise(r=>entered=r);const wait=new Promise(r=>release=r);
    const f=fixture({assertion:async()=>{entered();await wait;return 'fresh.one.proof';}});t.mock.method(globalThis,'fetch',f.fetch);
    const pending=f.run();await ready;f.revoke();release();await assert.rejects(pending,ContractReadUnavailable);assert.equal(f.calls,0);
  });
  test(`${service}: foreign assignments, revisions and extra private fields fail closed`,async t=>{
    const f=fixture();const original=JSON.stringify(f.value);
    for(const change of [v=>({...v,assignmentId:ids[3]}),v=>({...v,contractRevision:2}),v=>({...v,reviewText:'synthetic-private'})]){
      t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify(change(JSON.parse(original))),{headers:{'content-type':'application/json','cache-control':'no-store'}}));
      await assert.rejects(()=>f.run(),ContractReadUnavailable);t.mock.restoreAll();
    }
  });
  test(`${service}: references/participant substitution and non-approved eligibility deny`,async t=>{
    const f=fixture();const changes=service==='payment'?[v=>({...v,submissionId:ids[3]}),v=>({...v,submissionRevision:1}),v=>({...v,approvalId:ids[0]})]:
      [v=>({...v,fields:{...v.fields,[f.field]:[ids[3]]}}),v=>({...v,fields:{...v.fields,[f.field]:[ids[0],ids[0]]}}),v=>({...v,fields:{...v.fields,eligible:false}}),v=>({...v,fields:{eligible:true,[f.field]:[ids[1]]}})];
    for(const change of changes){t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify(change(f.value)),{headers:{'content-type':'application/json','cache-control':'no-store'}}));await assert.rejects(()=>f.run());t.mock.restoreAll();}
    if(service!=='payment')await assert.rejects(()=>f.run({...f.binding,accountId:ids[3]}));
  });
  test(`${service}: outbound proof denial never becomes SESSION_INVALID`,async t=>{
    const f=fixture();for(const status of [401,403,404,503]){
      t.mock.method(globalThis,'fetch',async()=>new Response('{"code":"SESSION_INVALID"}',{status}));
      await assert.rejects(()=>f.run(),e=>e.classification===(status===401||status===403?'CONTRACT_SERVICE_AUTH_UNAVAILABLE':status===404?'CONTRACT_CONTEXT_NOT_FOUND':'CONTRACT_UNAVAILABLE'));
      t.mock.restoreAll();
    }
  });
  test(`${service}: malformed, duplicate, oversized and unavailable responses deny`,async t=>{
    const f=fixture();for(const text of ['{',JSON.stringify(f.value)+'{}',JSON.stringify(f.value).replace('"contractRevision":1','"contractRevision":1,"contractRevision":1'),' '.repeat(8193)]){
      t.mock.method(globalThis,'fetch',async()=>new Response(text,{headers:{'content-type':'application/json','cache-control':'no-store'}}));await assert.rejects(()=>f.run());t.mock.restoreAll();
    }
    t.mock.method(globalThis,'fetch',async()=>{throw Error('Synthetic connection failure');});await assert.rejects(()=>f.run());
  });
  test(`${service}: omitted/production profile, untrusted URL and malformed method/path/action deny`,async t=>{
    const f=fixture();for(const options of [{},{profile:'REVIEWED_NON_PRODUCTION',environment:'production',origin:'https://example.invalid'},
      {profile:'REVIEWED_NON_PRODUCTION',environment:'test',origin:'http://example.invalid'},
      {profile:'REVIEWED_NON_PRODUCTION',environment:'test',origin:'https://example.invalid/untrusted'}])assert.throws(()=>new CandidateContractRead(options,f.ports));
    t.mock.method(globalThis,'fetch',f.fetch);for(const changed of [{method:'POST'},{path:f.binding.path+'?account='+ids[0]},{action:'READ_ASSIGNMENT'},{contractRevision:2147483648}])await assert.rejects(()=>f.run({...f.binding,...changed}));assert.equal(f.calls,0);
    const prior=process.env.NODE_ENV;t.after(()=>{if(prior===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prior;});process.env.NODE_ENV='production';await assert.rejects(()=>f.run());assert.equal(f.calls,0);
  });
  test(`${service}: total deadline includes a signer that ignores AbortSignal`,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});const f=fixture({assertion:()=>new Promise(()=>{})});t.mock.method(globalThis,'fetch',f.fetch);
    const pending=f.run();const denied=assert.rejects(pending,ContractReadUnavailable);t.mock.timers.tick(5000);await denied;assert.equal(f.calls,0);
  });
  test(`${service}: a late signer cannot dispatch after total timeout`,async t=>{
    t.mock.timers.enable({apis:['setTimeout']});let release;const wait=new Promise(r=>release=r);
    const f=fixture({assertion:async()=>{await wait;return 'late.expired.proof';}});t.mock.method(globalThis,'fetch',f.fetch);
    const pending=f.run(),denied=assert.rejects(pending,ContractReadUnavailable);t.mock.timers.tick(5000);await denied;release();await Promise.resolve();await Promise.resolve();assert.equal(f.calls,0);
  });
  test(`${service}: disclosure revocation rejects already received response`,async t=>{
    const f=fixture();t.mock.method(globalThis,'fetch',async()=>{const r=await f.fetch('http://127.0.0.1:12345'+f.binding.path,{method:'GET',redirect:'error',headers:{'X-Contract-Revision':'1'}});f.revoke();return r;});await assert.rejects(()=>f.run());
  });
  test(`${service}: real loopback redirect never forwards credentials`,async()=>{
    let forwarded=0;const target=createServer((req,res)=>{forwarded++;res.end('{}');});await new Promise(r=>target.listen(0,'127.0.0.1',r));
    const redirect=createServer((req,res)=>{res.writeHead(302,{Location:'http://127.0.0.1:'+target.address().port});res.end();});await new Promise(r=>redirect.listen(0,'127.0.0.1',r));
    try {const f=fixture();const reads=new CandidateContractRead({profile:'REVIEWED_NON_PRODUCTION',environment:'test',origin:'http://127.0.0.1:'+redirect.address().port},f.ports);await assert.rejects(()=>reads.read(f.binding,v=>v));assert.equal(forwarded,0);}
    finally{await Promise.all([new Promise(r=>redirect.close(r)),new Promise(r=>target.close(r))]);}
  });
}
