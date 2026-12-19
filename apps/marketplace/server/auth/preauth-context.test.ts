import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPreauthBootstrap,preauthPolicy,type PreauthContext,type PreauthContextStore} from './preauth-context.ts';
// Explicit in-memory port model, NOT durable custody/role or deployment evidence.
function fixture(origin='https://bff.test',allowLoopbackHttp=false) {
  let now=1000000, ready=true, revoked=false, capacity=10;
  const contexts=new Map<string,PreauthContext>(), tokens=new Map<string,{contextId:string;epoch:string;expiresAt:number}>();
  const originals=new Map<string,string>(); let allocated=0;
  const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
  function check(context:PreauthContext) {if(revoked || now>=context.expiresAt || contexts.get(context.selector)!==context)throw Error('Unavailable');}
  const store:PreauthContextStore={
    async resolveOrCreate(selector,candidate) {
      if(selector!==undefined) {const context=contexts.get(selector);if(!context)throw Error();check(context);return {context,created:false};}
      contexts.set(candidate.selector,candidate);allocated++;return {context:candidate,created:true};
    },
    async issueCsrf(context,token,_at,expiresAt) {const original=contexts.get(context.selector)!;check(original);if(tokens.size>=capacity)throw Error();tokens.set(digest(token),{contextId:context.contextId,epoch:context.epoch,expiresAt});},
    async requireCsrf(context,token) {const original=contexts.get(context.selector)!;check(original);const record=tokens.get(digest(token));if(!record || record.contextId!==context.contextId || record.epoch!==context.epoch || now>=record.expiresAt)throw Error();},
  };
  const handler=createPreauthBootstrap({origin,allowLoopbackHttp,store,now:()=>now,assertReady(){if(!ready)throw Error();}});
  const get=(cookie?:string,headers:Record<string,string>={})=>handler(new Request(origin+'/api/v1/client-context',{headers:{...(cookie?{cookie}:{}),...headers}}));
  return {get,handler,contexts,tokens,originals,store,setNow:(v:number)=>{now=v;},setReady:(v:boolean)=>{ready=v;},revoke:()=>{revoked=true;},setCapacity:(n:number)=>{capacity=n;},allocated:()=>allocated};
}
test('pre-auth factory default-denies; configured fixture returns only opaque token and scoped cookie',async()=>{
  assert.equal((await createPreauthBootstrap()(new Request('https://bff.test/api/v1/client-context'))).status,503);
  const f=fixture(),response=await f.get(),body=await response.json();
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual(Object.keys(body),['csrfToken']);assert.match(body.csrfToken,/^[A-Za-z0-9_-]{43}$/);
  const cookie=response.headers.get('set-cookie')!;
  assert.match(cookie,/^gigzlk-preauth=/);for(const part of ['Path=/','HttpOnly','SameSite=Lax','Secure'])assert.ok(cookie.includes(part));assert.ok(!cookie.includes('Domain='));assert.ok(!cookie.includes('Max-Age='));assert.ok(cookie.includes('Expires='));
  assert.ok(!JSON.stringify([...f.tokens]).includes(body.csrfToken));
});
test('concurrent tabs reuse context and independently valid tokens without cookie renewal or operation rebinding',async()=>{
  const f=fixture(),initial=await f.get(),cookie=initial.headers.get('set-cookie')!.split(';')[0],context=[...f.contexts.values()][0];
  const first=(await initial.json()).csrfToken; f.originals.set(context.contextId,'original-pending-operation');
  const responses=await Promise.all([f.get(cookie),f.get(cookie),f.get(cookie)]);
  for(const response of responses){assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),null);await f.store.requireCsrf(context,(await response.json()).csrfToken,1000000);}
  await f.store.requireCsrf(context,first,1000000);assert.equal(f.allocated(),1);assert.equal(f.originals.get(context.contextId),'original-pending-operation');
  f.setCapacity(f.tokens.size);assert.equal((await f.get(cookie)).status,503);await f.store.requireCsrf(context,first,1000000);
});
test('absolute context and CSRF expiry never rotate/rebind an existing cookie or clear pending evidence',async()=>{
  const f=fixture(),response=await f.get(),cookie=response.headers.get('set-cookie')!.split(';')[0],context=[...f.contexts.values()][0],token=(await response.json()).csrfToken;
  f.originals.set(context.contextId,'pending');f.setNow(context.issuedAt+preauthPolicy.csrfTtlMs);
  await assert.rejects(()=>f.store.requireCsrf(context,token,0));const renewal=await f.get(cookie);assert.equal(renewal.status,200);assert.equal(renewal.headers.get('set-cookie'),null);
  f.setNow(context.expiresAt);const expired=await f.get(cookie);assert.equal(expired.status,503);assert.equal(expired.headers.get('set-cookie'),null);assert.equal(f.allocated(),1);assert.equal(f.originals.get(context.contextId),'pending');
});
test('unknown/duplicate/malformed/foreign/revoked context denies with zero replacement allocation',async()=>{
  const f=fixture(),initial=await f.get(),cookie=initial.headers.get('set-cookie')!.split(';')[0];
  for(const value of ['gigzlk-preauth='+'x'.repeat(43),cookie+'; '+cookie,'gigzlk-preauth=bad'])assert.equal((await f.get(value)).status,503);
  assert.equal((await f.get(cookie,{origin:'https://foreign.test'})).status,403);assert.equal((await f.get(cookie,{'sec-fetch-site':'cross-site'})).status,403);
  f.revoke();assert.equal((await f.get(cookie)).status,503);assert.equal(f.allocated(),1);
});
test('cookie Secure exception requires explicitly approved loopback HTTP and readiness',async()=>{
  for(const [origin,approved,status] of [['http://127.0.0.1:3333',false,503],['http://127.0.0.1:3333',true,200],['http://remote.test',true,503]] as const){
    const f=fixture(origin,approved),response=await f.get();assert.equal(response.status,status);if(status===200)assert.ok(!response.headers.get('set-cookie')!.includes('Secure'));}
  const f=fixture();f.setReady(false);assert.equal((await f.get()).status,503);assert.equal(f.allocated(),0);
});
test('token validity is capped by absolute context expiry and foreign context tokens deny',async()=>{
  const f=fixture(),initial=await f.get(),context=[...f.contexts.values()][0],cookie=initial.headers.get('set-cookie')!.split(';')[0];
  const other=await f.get(),foreignToken=(await other.json()).csrfToken;
  await assert.rejects(()=>f.store.requireCsrf(context,foreignToken,1000000));
  f.setNow(context.expiresAt-1000);const response=await f.get(cookie),token=(await response.json()).csrfToken;
  assert.equal(response.status,200);await f.store.requireCsrf(context,token,0);
  f.setNow(context.expiresAt);await assert.rejects(()=>f.store.requireCsrf(context,token,0));assert.equal((await f.get(cookie)).status,503);
});
test('context expiry after issuance wait and post-wait restore denial withhold token/cookie response',async()=>{
  for(const mode of ['expiry','restore'] as const){
    const f=fixture(),original=f.store.issueCsrf.bind(f.store);
    f.store.issueCsrf=async(context,token,now,expiresAt)=>{await original(context,token,now,expiresAt);if(mode==='expiry')f.setNow(context.expiresAt);else f.setReady(false);};
    const response=await f.get();assert.equal(response.status,503);assert.equal(response.headers.get('set-cookie'),null);assert.deepEqual(await response.json(),{code:'AUTH_UNAVAILABLE'});
  }
});
