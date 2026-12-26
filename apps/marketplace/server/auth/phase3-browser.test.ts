import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPhase3Browser,phase3BrowserFence,type Phase3BrowserOptions} from '../../lib/phase3-browser.ts';
function fixture(){const values=new Map<string,string>();let tail=Promise.resolve(),sequence=0,cookie=false,allocations=0;const calls:Array<{path:string;init:RequestInit|undefined}>=[];
  const options:Phase3BrowserOptions={storage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>{values.set(key,value);},removeItem:key=>{values.delete(key);}},owner:()=>`fixture-${++sequence}`,
    lock<T>(run:()=>Promise<T>){const next=tail.then(run);tail=next.then(()=>{},()=>{});return next;},
    fetcher:async(path,init)=>{calls.push({path:String(path),init});if(String(path)==='/api/v1/client-context'){const mode=new Headers(init?.headers).get('x-gigzlk-context-mode');if(!cookie){if(mode!=='bootstrap')return Response.json({code:'AUTH_UNAVAILABLE'},{status:503});cookie=true;allocations++;}return Response.json({csrfToken:'a'.repeat(43)});}
      if(String(path)==='/api/v1/auth/login')return Response.json({code:'SIGN_IN_COOKIE_PENDING'},{status:202});
      if(String(path)==='/api/v1/auth/session')return Response.json({code:'AUTHENTICATED'});
      return Response.json({code:'REGISTERED'},{status:201});},};
  return {values,calls,options,allocations:()=>allocations,client:()=>createPhase3Browser(options)};
}
test('serialized cross-tab first contact confirms cookie twice and submits credentials only after confirmation',async()=>{
  const f=fixture(),a=f.client(),b=f.client();assert.deepEqual(await Promise.all([a.prepare(),b.prepare()]),[{kind:'ready'},{kind:'ready'}]);assert.equal(f.allocations(),1);
  assert.ok(f.calls.every(call=>call.init?.method!=='POST'));
  const result=await a.submit('LOGIN',{email:'synthetic@example.test',password:'not-a-real-password'});assert.deepEqual(result,{kind:'success',code:'AUTHENTICATED'});
  const post=f.calls.findIndex(call=>call.init?.method==='POST');assert.equal(new Headers(f.calls[post-1].init?.headers).get('x-gigzlk-context-mode'),'confirm');assert.equal(f.calls.at(-1)?.path,'/api/v1/auth/session');
  assert.ok(!JSON.stringify([...f.values]).includes('password'));assert.ok(!JSON.stringify([...f.values]).includes('csrf'));
  assert.equal((await b.submit('LOGIN',{email:'synthetic@example.test',password:'second'})).kind,'pending');assert.equal(f.calls.filter(call=>call.init?.method==='POST').length,1);
});
test('failed cookie confirmation never submits credentials and persists uncertainty across clients',async()=>{
  const f=fixture(),base=f.options.fetcher;f.options.fetcher=async(path,init)=>new Headers(init?.headers).get('x-gigzlk-context-mode')==='confirm'?Response.json({code:'AUTH_UNAVAILABLE'},{status:503}):base(path,init);
  const a=f.client();assert.equal((await a.prepare()).kind,'pending');assert.equal((await f.client().prepare()).kind,'pending');assert.equal(f.calls.filter(call=>call.init?.method==='POST').length,0);assert.match(f.values.get(phase3BrowserFence)!,/UNCERTAIN/);
});
test('lost initial bootstrap ACK retains cross-tab fence and late response cannot release it',async()=>{
  const f=fixture();let release!:(value:Response)=>void;f.options.timeoutMs=10;f.options.fetcher=()=>new Promise<Response>(resolve=>{release=resolve;});
  const client=f.client();assert.equal((await client.prepare()).kind,'pending');release(Response.json({csrfToken:'a'.repeat(43)}));await new Promise(resolve=>setTimeout(resolve,5));assert.match(f.values.get(phase3BrowserFence)!,/UNCERTAIN/);assert.equal((await f.client().prepare()).kind,'pending');
});
test('lost mutation acknowledgement never retries or accepts bare/Auth-only login success',async()=>{
  for(const mode of ['lost','bare','auth-only']){const f=fixture(),a=f.client();assert.equal((await a.prepare()).kind,'ready');const base=f.options.fetcher;let posts=0;
    // Client snapshots options at construction; create a separately prepared client
    // with the fault installed before construction, preserving shared generation.
    f.options.fetcher=async(path,init)=>{if(init?.method==='POST'){posts++;if(mode==='lost')throw Error('Lost response');return Response.json(mode==='bare'?{}:{code:'AUTHENTICATED'});}return base(path,init);};
    const b=f.client();assert.equal((await b.prepare()).kind,'ready');assert.equal((await b.submit('LOGIN',{email:'fixture@example.test',password:'synthetic'})).kind,'pending');assert.equal((await f.client().submit('LOGIN',{})).kind,'pending');assert.equal(posts,1);}
});
test('reconciliation is existing-cookie read only and never releases unresolved operation ownership',async()=>{
  const f=fixture();f.values.set(phase3BrowserFence,JSON.stringify({version:1,state:'UNCERTAIN',owner:'original'}));const client=f.client();assert.equal((await client.reconcile()).kind,'pending');assert.match(f.values.get(phase3BrowserFence)!,/original/);assert.equal(f.allocations(),0);assert.equal(f.calls.length,1);assert.equal(new Headers(f.calls[0].init?.headers).get('x-gigzlk-context-mode'),'reconcile');
});
test('cross-tab ownership replacement invalidates a late bootstrap response without clearing the new owner',async()=>{
  const f=fixture();f.options.fetcher=async()=>{f.values.set(phase3BrowserFence,JSON.stringify({version:1,state:'UNCERTAIN',owner:'independent-new-owner'}));return Response.json({csrfToken:'a'.repeat(43)});};assert.equal((await f.client().prepare()).kind,'pending');assert.match(f.values.get(phase3BrowserFence)!,/independent-new-owner/);
});

test('strict optional profile facts do not break login cookie confirmation or accept Admin claims',async()=>{
 for(const bad of [false,true]){const f=fixture(),base=f.options.fetcher;f.options.fetcher=async(path,init)=>String(path).endsWith('/auth/session')?Response.json({code:'AUTHENTICATED',profileFacts:{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:bad?'ADMIN':'WORKER',revision:1}]}},{headers:{'Cache-Control':'no-store'}}):base(path,init);const client=f.client();await client.prepare();assert.equal((await client.submit('LOGIN',{email:'synthetic@example.test',password:'not-a-real-password'})).kind,bad?'pending':'success');}
});
