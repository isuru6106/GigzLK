import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Pool} from 'pg';
import {readBffPhase3Config,phase3Origin} from './phase3-config.ts';
import {createPhase3Bff,type Phase3BffBindings} from './phase3-composition.ts';
import {PostgresPreauthContext} from './postgres-preauth-context.ts';
import type {PreauthContext} from './preauth-context.ts';
import {harness,credentials,now} from './test-model.ts';
const config={enabled:true,origin:phase3Origin} as const;
const testEnv:Record<string,string|undefined>=process.env;
const previous=testEnv.NODE_ENV;testEnv.NODE_ENV='test';
test.after(()=>{if(previous===undefined)delete testEnv.NODE_ENV;else testEnv.NODE_ENV=previous;});
function fixture(){const h=harness();let ready=true,role=true,prepared=0,confirmed=0;
  const bindings:Phase3BffBindings={preauthPool:{} as Pool,preauthOptions:{profile:'REVIEWED_NON_PRODUCTION',origin:phase3Origin,restoreEpoch:'11111111-1111-4111-8111-111111111111',assertCurrent(){if(!ready)throw Error();}},
    assertCurrent(){if(!ready)throw Error();},async requireRoles(){if(!role)throw Error();},async classify(){return 'PREAUTH';},async authenticatedContext(){return Response.json({csrfToken:'a'.repeat(43)});},
    proofs:{issue(){throw Error('Not provisioned');}},async auth(){return {dependencies:h.deps,delivery:{async prepare(){prepared++;return {sessionSelector:'a'.repeat(42)+'A',recoverySelector:'b'.repeat(42)+'A',expiresAt:now+10000};},async confirm(){confirmed++;h.model.seed();}}};}};
  return {h,bindings,graph:()=>createPhase3Bff(config,bindings),setReady:(value:boolean)=>{ready=value;},setRole:(value:boolean)=>{role=value;},prepared:()=>prepared,confirmed:()=>confirmed};
}
const login=()=>new Request(phase3Origin+'/api/v1/auth/login',{method:'POST',headers:{origin:phase3Origin,'content-type':'application/json','sec-fetch-site':'same-origin'},body:JSON.stringify(credentials)});
test('Phase3 opt-in rejects production/wrong profile/origin and flags alone supply no bindings',async()=>{
  assert.equal(readBffPhase3Config({}).enabled,false);
  for(const change of [{NODE_ENV:'production'},{BFF_PHASE3_PROFILE:'guess'},{MARKETPLACE_BFF_ORIGIN:'http://localhost:18081'},{BFF_PHASE3_ENABLED:'1'}])assert.throws(()=>readBffPhase3Config({BFF_PHASE3_ENABLED:'true',BFF_PHASE3_PROFILE:'LOCAL_REVIEWED_V1',MARKETPLACE_BFF_ORIGIN:phase3Origin,NODE_ENV:'test',...change}));
  const graph=createPhase3Bff(config);assert.equal((await graph.context(new Request(phase3Origin+'/api/v1/client-context'))).status,503);assert.equal((await graph.auth(login(),'login')).status,503);assert.equal((await graph.account(login(),'REGISTER')).status,503);
});
test('missing role or protected restore denies before any password work',async()=>{
  for(const kind of ['roles','restore']){const f=fixture(),graph=f.graph();if(kind==='roles')f.setRole(false);else f.setReady(false);assert.equal((await graph.auth(login(),'login')).status,503);assert.equal(f.h.calls.login,0);assert.equal(f.prepared(),0);}
});
test('mounted context adapter consumes shared store factory and Expires-only cookie; confirm never allocates without cookie',async t=>{
  const f=fixture();let context:PreauthContext|undefined,allocations=0;
  t.mock.method(PostgresPreauthContext.prototype,'now',async()=>1000000);
  t.mock.method(PostgresPreauthContext.prototype,'resolveOrCreate',async(selector:string|undefined,candidate:PreauthContext)=>{if(!selector){context=candidate;allocations++;return {context,created:true};}assert.equal(selector,context!.selector);return {context:context!,created:false};});
  t.mock.method(PostgresPreauthContext.prototype,'issueCsrf',async()=>{});
  const graph=f.graph(),get=(mode:string,cookie?:string)=>graph.context(new Request(phase3Origin+'/api/v1/client-context',{headers:{'x-gigzlk-context-mode':mode,...(cookie?{cookie}:{})}}));
  assert.equal((await get('confirm')).status,503);assert.equal(allocations,0);
  const first=await get('bootstrap');assert.equal(first.status,200);assert.deepEqual(Object.keys(await first.json()),['csrfToken']);assert.match(first.headers.get('set-cookie')!,/; Expires=/);assert.ok(!first.headers.get('set-cookie')!.includes('Max-Age'));
  const second=await get('confirm',first.headers.get('set-cookie')!.split(';')[0]);assert.equal(second.status,200);assert.equal(second.headers.get('set-cookie'),null);assert.equal(allocations,1);
});
test('quarantined custody never falls through to pre-auth allocation',async()=>{const f=fixture();f.bindings.classify=async()=> 'QUARANTINED';assert.equal((await f.graph().context(new Request(phase3Origin+'/api/v1/client-context'))).status,503);});
test('context rejects unknown query/mode and foreign origin before cookie work',async()=>{
  const f=fixture(),graph=f.graph();assert.equal((await graph.context(new Request(phase3Origin+'/api/v1/client-context?actor=guessed'))).status,400);assert.equal((await graph.context(new Request(phase3Origin+'/api/v1/client-context',{headers:{'x-gigzlk-context-mode':'guess'}}))).status,400);assert.equal((await graph.context(new Request(phase3Origin+'/api/v1/client-context',{headers:{origin:'https://foreign.test'}}))).status,403);
});
test('confirmed activation prepares pending session/Strict recovery cookies without exposing credentials',async()=>{
  const f=fixture(),response=await f.graph().auth(login(),'login');assert.equal(response.status,202);assert.deepEqual(await response.json(),{code:'SIGN_IN_COOKIE_PENDING'});const cookies=response.headers.getSetCookie();assert.equal(cookies.length,2);assert.match(cookies[0],/HttpOnly; Secure; SameSite=Lax; Expires=/);assert.match(cookies[1],/__Host-gigzlk-recovery=.*HttpOnly; Secure; SameSite=Strict; Expires=/);assert.equal(f.prepared(),1);assert.equal(JSON.stringify(cookies).includes('synthetic-access-token'),false);
});
test('activation/receipt uncertainty never writes cookies or reports rollback/success',async()=>{
  for(const mode of ['activation','receipt','restore'] as const){const f=fixture();const original=f.bindings.auth!;f.bindings.auth=async(...args)=>{const scope=await original(...args);return {...scope,delivery:{...scope.delivery,async prepare(binding){if(mode==='receipt')throw Error('Lost commit acknowledgement');const pending=await scope.delivery.prepare(binding);if(mode==='restore')f.setReady(false);return pending;}}};};if(mode==='activation')f.h.model.activationUncertain=true;
    const response=await f.graph().auth(login(),'login');assert.equal(response.status,503);assert.equal(response.headers.get('set-cookie'),null);assert.equal(f.h.model.record?.reconciliation,true);}
});
test('session only succeeds after delivery confirmation and authoritative current-session check',async()=>{
  const f=fixture(),response=await f.graph().auth(new Request(phase3Origin+'/api/v1/auth/session'),'session');assert.equal(response.status,200);assert.equal((await response.json()).code,'AUTHENTICATED');assert.equal(f.confirmed(),1);assert.equal(f.h.calls.current,1);
});
test('register/reset missing receiver and account/protected-search bindings remain unavailable',async()=>{
  const f=fixture();for(const action of ['REGISTER','REQUEST_PASSWORD_RESET','CONFIRM_PASSWORD_RESET'] as const)assert.equal((await f.graph().account(login(),action)).status,503);await assert.rejects(()=>f.graph().business());
});

test('profile facts and successful session confirmation alone never install dashboard authority',async()=>{
  const f=fixture();const prior=f.h.deps.auth.current;f.h.deps.auth.current=async(...args)=>({...await prior(...args),accountId:'11111111-1111-4111-8111-111111111111'});f.h.deps.profileFacts={assertCurrent(){},async read(){return {version:'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',profiles:[{kind:'WORKER',revision:1},{kind:'PUBLISHER',revision:2}]};}};
  const session=await f.graph().auth(new Request(phase3Origin+'/api/v1/auth/session'),'session');assert.equal(session.status,200);
  assert.equal((await session.json()).profileFacts.profiles.length,2);
  for(const path of ['publisher/jobs','applications/me','offers']){const response=await f.graph().dashboard(new Request(phase3Origin+'/api/v1/'+path));assert.equal(response.status,503);assert.deepEqual(await response.json(),{code:'AUTH_UNAVAILABLE',recovery:'PENDING'});}
});
test('restore denial after authoritative session cleanup withholds disclosure',async()=>{
  const f=fixture();f.h.deps.auth.current=async()=>{f.setReady(false);return {status:'ACTIVE',audience:'marketplace',sessionId:'synthetic-session'};};const response=await f.graph().auth(new Request(phase3Origin+'/api/v1/auth/session'),'session');assert.equal(response.status,503);assert.equal(response.headers.get('set-cookie'),null);
});
test('restore denial during namespace wait preserves original intent and stops subsequent admission/password work',async()=>{
  const f=fixture();const original=f.h.deps.auth.namespace;f.h.deps.auth.namespace=async binding=>{const result=await original(binding);f.setReady(false);return result;};const response=await f.graph().auth(login(),'login');assert.equal(response.status,503);assert.equal(f.h.calls.login,0);assert.equal(f.h.calls.prepare,0);assert.equal(f.h.model.record?.reconciliation,true);assert.equal(response.headers.get('set-cookie'),null);
});
