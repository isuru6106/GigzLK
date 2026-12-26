import {test} from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {randomUUID} from 'node:crypto';
import {createUserProfileFactsClient} from './marketplace-profile-facts.ts';
test('User eligibility client binds account/kind and rejects forged or private extra facts',async()=>{
 const account=randomUUID();let patch:Record<string,unknown>={},status=200,calls=0,allowed=true;
 const server=createServer(async(req,res)=>{calls++;assert.equal(req.url,'/internal/v1/users/eligibility');assert.equal(req.headers.authorization,'Bearer a.b.c');let text='';for await(const c of req)text+=c;const body=JSON.parse(text);assert.equal(body.accountId,account);res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({...body,eligible:true,revision:3,...patch}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const client=createUserProfileFactsClient({origin:'http://127.0.0.1:'+(server.address() as {port:number}).port,async assertion(){return 'a.b.c';},assertCurrent(){if(!allowed)throw Error('PRIVATE_PROVIDER_ERROR');}});
 try{assert.deepEqual(await client.read(account,new AbortController().signal),{version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:3},{kind:'PUBLISHER',revision:3}]});
 for(patch of [{accountId:randomUUID()},{kind:'ADMIN'},{roles:['ADMIN']},{mfa:true},{revision:null},{revision:0},{eligible:'true'}])await assert.rejects(()=>client.read(account,new AbortController().signal),e=>!String(e).includes('PRIVATE_'));
 patch={eligible:false,revision:null};assert.deepEqual((await client.read(account,new AbortController().signal)).profiles,[]);
 const before=calls;allowed=false;await assert.rejects(()=>client.read(account,new AbortController().signal));assert.equal(calls,before);allowed=true;status=403;await assert.rejects(()=>client.read(account,new AbortController().signal));
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
test('withheld User assertion respects outer abort and produces no late dispatch',async(t)=>{let dispatched=0;t.mock.method(globalThis,'fetch',async()=>{dispatched++;throw Error('Unexpected dispatch');});let release!:(v:string)=>void,calls=0;const client=createUserProfileFactsClient({origin:'https://user.example.invalid',assertion(){calls++;return new Promise(r=>{release=r;});},assertCurrent(){}});const controller=new AbortController();const request=client.read(randomUUID(),controller.signal);controller.abort();await assert.rejects(()=>request);release('a.b.c');await new Promise(r=>setImmediate(r));assert.equal(calls,1);assert.equal(dispatched,0);});

test('configured signing deadline retains capacity and consumes late failures without dispatch',async(t)=>{
 let dispatched=0;const releases:Array<()=>void>=[];t.mock.method(globalThis,'fetch',async()=>{dispatched++;throw Error('Unexpected dispatch');});
 const client=createUserProfileFactsClient({origin:'https://user.example.invalid',assertion(){return new Promise((resolve,reject)=>{const index=releases.length;releases.push(()=>index%2?reject(Error('PRIVATE_LATE_FAILURE')):resolve('a.b.c'));});},assertCurrent(){}});
 const work=Array.from({length:4},()=>client.read(randomUUID(),new AbortController().signal));const results=await Promise.allSettled(work);assert.ok(results.every(v=>v.status==='rejected'));assert.equal(releases.length,4);await assert.rejects(()=>client.read(randomUUID(),new AbortController().signal));assert.equal(releases.length,4);
 releases.forEach(release=>release());await new Promise(r=>setImmediate(r));assert.equal(dispatched,0);
});
