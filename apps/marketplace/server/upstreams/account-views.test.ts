import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {randomBytes,randomUUID} from "node:crypto";
import {createAccountViews,type AccountViewOptions} from "./account-views.ts";
import {AccountViewError,profileInput} from "../../lib/account-views.ts";
import {createPhase3Bff} from "../auth/phase3-composition.ts";
import type {DashboardSession} from "./dashboard-records.ts";
const account=randomUUID(),foreign=randomUUID(),reference=randomBytes(32).toString('base64url'),origin='https://localhost:18444';
const profile={accountId:account,kind:'WORKER',displayName:'Own profile',biography:'About work',state:'ACTIVE',discoverable:false,revision:1,updatedAt:'2027-01-01T00:00:00.000Z'};
const update={expectedRevision:1,displayName:'Updated name',biography:'Updated biography',state:'ACTIVE',discoverable:false};
const contract={reference,assignmentId:randomUUID(),contractId:randomUUID(),workerAccountId:account,publisherAccountId:foreign,state:'CONTRACT_ACCEPTED',revision:1,acceptedContractRevision:1};
const req=(path='/me/profiles/WORKER',input?:unknown)=>new Request(origin+'/api/v1'+path,{method:input?'PUT':'GET',headers:{origin,...(input?{'content-type':'application/json','x-csrf-token':'fixture-csrf'}:{})},...(input?{body:JSON.stringify(input)}:{})});
function fixture(){
  const end=Date.now()+60000;
  const session:DashboardSession={accountId:account,sessionExpiresAt:end,selected:{binding:{callerIssuer:'bff-fixture',serviceAudience:'auth-fixture',application:'MARKETPLACE',contextBinding:'context',bffEpoch:'epoch',operationId:randomUUID(),selectionGeneration:1,operationFence:1,admission:{namespaceId:randomUUID(),epoch:randomUUID(),attemptComponent:randomUUID(),attemptId:randomUUID()}},authenticatedContextId:'authenticated-context',authenticatedEpoch:'auth-epoch',accessToken:'synthetic-server-token',sessionId:randomUUID(),accessExpiresAt:end,sessionExpiresAt:end,operationId:randomUUID()}};
  let revoked=false,calls=0,status=200,body:unknown=profile,source:unknown={items:[contract],nextCursor:null},sessionError:unknown,associationCalls=0;
  const events:string[]=[];
  type Authority={-readonly[K in keyof AccountViewOptions['authority']]:AccountViewOptions['authority'][K]};
  const authority:Authority={assertCurrent(){if(revoked)throw Error('private restore failure');},async authorize(ticket){events.push('authorize');return {ticket,grantId:randomUUID(),grantVersion:1};},requireCurrent(){if(revoked)throw Error('private grant failure');},async credentials(){return {authorization:'Bearer synthetic-server-token'};},async requireAssociation(){associationCalls++;},async requireDisclosure(){events.push('disclose');},async requireCsrf(request){if(request.headers.get('x-csrf-token')!=='fixture-csrf')throw new AccountViewError(403);},async begin(){events.push('begin');return {assertCurrent(){if(revoked)throw Error('fenced');},async confirmed(){events.push('confirmed');},async uncertain(){events.push('uncertain');}};}};
  const options:AccountViewOptions={maxInFlight:2,profile:{origin:'http://127.0.0.1:19999',allowDisposableLoopback:true},authority,contracts:{async read(permit){return permit.ticket.selection.type==='contracts'&&permit.ticket.selection.reference?(source as {items:unknown[]}).items[0]:source;}}};
  const readSession=async()=>{if(sessionError)throw sessionError;return session;};
  const fetcher:typeof fetch=async(_url,init)=>{calls++;events.push('fetch');assert.equal(init?.credentials,'omit');assert.equal((init?.headers as Record<string,string>).authorization,'Bearer synthetic-server-token');return Response.json(body,{status,headers:{'cache-control':'no-store'}});};
  return {options,authority,session,events,handler:()=>createAccountViews(options,readSession,origin,fetcher),readSession,fetcher,calls:()=>calls,associationCalls:()=>associationCalls,set(v:{status?:number;body?:unknown;source?:unknown;sessionError?:unknown}){if(v.status)status=v.status;if(v.body!==undefined)body=v.body;if(v.source!==undefined)source=v.source;if(v.sessionError)sessionError=v.sessionError;},revoke:()=>{revoked=true;}};
}
test('unconfigured Phase 3 profile and Contract route composition remains unavailable',async()=>{
  const graph=createPhase3Bff({enabled:false,origin});
  for(const path of ['/me/profiles/WORKER','/me/contracts'])assert.equal((await graph.dashboard(req(path),'accountViews')).status,503);
});
test('own profile read verifies association and projects no account IDs or credentials',async()=>{
  const f=fixture(),response=await f.handler()(req());assert.equal(response.status,200);
  const value=await response.json();assert.equal(value.displayName,profile.displayName);assert.equal(value.accountId,undefined);assert.equal(JSON.stringify(value).includes('server-only'),false);assert.equal(f.associationCalls(),1);
});
test('profile update validates, begins durably before dispatch and confirms only after disclosure',async()=>{
  const f=fixture();f.set({body:{...profile,...update,revision:2}});
  const response=await f.handler()(req(undefined,update));assert.equal(response.status,200);
  assert.ok(f.events.indexOf('begin')<f.events.indexOf('fetch'));assert.ok(f.events.indexOf('disclose')<f.events.indexOf('confirmed'));
});
for(const invalid of [{...update,accountId:foreign},{...update,expectedRevision:-1},{...update,expectedRevision:2147483647},{...update,displayName:' '},{...update,biography:'x'.repeat(2001)},{...update,state:'WITHDRAWN',discoverable:true}])test('invalid own-profile payload fails before upstream mutation',async()=>{
  const f=fixture();assert.equal((await f.handler()(req(undefined,invalid))).status,400);assert.equal(f.calls(),0);assert.equal(f.events.includes('begin'),false);
});
test('initial profile revision zero is valid without granting ownership',()=>{assert.equal(profileInput({...update,expectedRevision:0}).expectedRevision,0);});
test('CSRF/foreign origin and browser account selectors never reach upstream',async()=>{
  for(const request of [new Request(origin+'/api/v1/me/profiles/WORKER',{method:'PUT',headers:{origin,'content-type':'application/json'},body:JSON.stringify(update)}),new Request('https://foreign.test/api/v1/me/profiles/WORKER',{headers:{origin:'https://foreign.test'}}),req('/me/profiles/WORKER?accountId='+foreign)]){
    const f=fixture();assert.ok([400,403].includes((await f.handler()(request)).status));assert.equal(f.calls(),0);
  }
});
test('only trusted authoritative session errors classify as user 401; other faults stay sanitized 503',async()=>{
  for(const error of [new AccountViewError(401),Error('private custody failure'),Object.assign(Error('service proof'),{status:401,code:'SESSION_INVALID'})]){
    const f=fixture();f.set({sessionError:error});const response=await f.handler()(req());assert.equal(response.status,error instanceof AccountViewError?401:503);assert.equal(JSON.stringify(await response.json()).includes('private'),false);
  }
});
for(const status of [401,403,500,503])test(`upstream ${status} never masquerades as native user invalidity`,async()=>{
  const f=fixture();f.set({status,body:{code:'SESSION_INVALID',message:'private upstream failure'}});const response=await f.handler()(req());assert.equal(response.status,503);assert.deepEqual(await response.json(),{code:'AUTH_UNAVAILABLE',recovery:'PENDING'});
});
test('coarse grant 403 differs from concealed 404 and authorized empty Contract page',async()=>{
  const f=fixture();f.authority.authorize=async()=>{throw new AccountViewError(403);};assert.equal((await f.handler()(req('/me/contracts'))).status,403);
  const missing=fixture();missing.set({status:404});assert.equal((await missing.handler()(req())).status,404);
  const empty=fixture();empty.set({source:{items:[],nextCursor:null}});const response=await empty.handler()(req('/me/contracts'));assert.equal(response.status,200);assert.deepEqual(await response.json(),{items:[],nextCursor:null});assert.equal(empty.associationCalls(),1);
});
test('Contract list/detail use approved opaque handles and strip native IDs/parties/terms',async()=>{
  const f=fixture();for(const path of ['/me/contracts','/me/contracts/'+reference]){const response=await f.handler()(req(path));assert.equal(response.status,200);const text=JSON.stringify(await response.json());for(const secret of [account,foreign,contract.assignmentId,contract.contractId])assert.equal(text.includes(secret),false);}
});
test('foreign Contract rows or missing participant source fail closed instead of empty success',async()=>{
  const f=fixture();f.set({source:{items:[{...contract,workerAccountId:foreign}],nextCursor:null}});assert.equal((await f.handler()(req('/me/contracts'))).status,503);
  const absent=fixture();const handler=createAccountViews({...absent.options,contracts:undefined},absent.readSession,origin,absent.fetcher);assert.equal((await handler(req('/me/contracts'))).status,503);
});
test('post-IO grant revocation withholds profile and retains mutation uncertainty',async()=>{
  const f=fixture();f.authority.requireAssociation=async()=>{f.revoke();};assert.equal((await f.handler()(req(undefined,update))).status,503);assert.ok(f.events.includes('uncertain'));assert.ok(!f.events.includes('confirmed'));
});
test('unconfirmed receipt completion cannot become profile update success',async()=>{
  const f=fixture();f.authority.begin=async()=>({assertCurrent(){},async confirmed(){throw Error('lost commit ACK');},async uncertain(){f.events.push('uncertain');}});assert.equal((await f.handler()(req(undefined,update))).status,503);assert.ok(f.events.includes('uncertain'));
});
test('wrong outbound account credential cannot begin or dispatch a profile mutation',async()=>{
  const f=fixture();f.authority.credentials=async()=>({authorization:'Bearer foreign-token'});
  assert.equal((await f.handler()(req(undefined,update))).status,503);assert.equal(f.calls(),0);assert.equal(f.events.includes('begin'),false);
});
test('duplicate and oversized update JSON reject before mutation intent',async()=>{
  for(const body of ['{"expectedRevision":1,"expectedRevision":0}',JSON.stringify({...update,biography:'x'.repeat(20000)})]){
    const f=fixture();const request=new Request(origin+'/api/v1/me/profiles/WORKER',{method:'PUT',headers:{origin,'content-type':'application/json','x-csrf-token':'fixture-csrf'},body});
    assert.equal((await f.handler()(request)).status,400);assert.equal(f.calls(),0);assert.equal(f.events.includes('begin'),false);
  }
});
test('timeout retains in-flight source capacity until actual settlement with no late success',async()=>{
  const f=fixture();let release!:()=>void,calls=0;const held=new Promise<void>(r=>{release=r;});
  const handler=createAccountViews({...f.options,maxInFlight:1,contracts:{async read(){calls++;if(calls===1)await held;return {items:[contract],nextCursor:null};}}},f.readSession,origin);
  const response=await handler(req('/me/contracts'),performance.now()+30);assert.equal(response.status,503);
  assert.equal((await handler(req('/me/contracts'))).status,503);assert.equal(calls,1);
  release();await new Promise<void>(r=>setImmediate(r));
  assert.equal((await handler(req('/me/contracts'))).status,200);
});
test('concealed Contract error still requires current final disclosure',async()=>{
  const f=fixture();f.authority.requireDisclosure=async()=>{f.revoke();};
  const handler=createAccountViews({...f.options,contracts:{async read(){throw new AccountViewError(404);}}},f.readSession,origin);
  assert.equal((await handler(req('/me/contracts/'+reference))).status,503);
});
test('source or grant 401 cannot impersonate authoritative user session rejection',async()=>{
  const f=fixture();const handler=createAccountViews({...f.options,contracts:{async read(){throw new AccountViewError(401);}}},f.readSession,origin);
  assert.equal((await handler(req('/me/contracts/'+reference))).status,503);
  const grant=fixture();grant.authority.authorize=async()=>{throw new AccountViewError(401);};
  assert.equal((await grant.handler()(req())).status,503);
});
test('real loopback profile adapter uses exact native GET/PUT without browser identity forwarding',async()=>{
  const f=fixture(),observed:string[]=[];
  const server=createServer((request,response)=>{observed.push(request.method+' '+request.url);assert.equal(request.headers.cookie,undefined);response.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});response.end(JSON.stringify(profile));});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{const handler=createAccountViews({...f.options,profile:{origin:'http://127.0.0.1:'+(server.address() as {port:number}).port,allowDisposableLoopback:true}},f.readSession,origin);assert.equal((await handler(req())).status,200);assert.equal((await handler(req(undefined,update))).status,200);assert.deepEqual(observed,['GET /internal/v1/users/me/profiles/WORKER','PUT /internal/v1/users/me/profiles/WORKER']);}
  finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
