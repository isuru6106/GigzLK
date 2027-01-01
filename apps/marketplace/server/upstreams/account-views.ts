import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Budget, ServiceCredentials } from "../../../../packages/bff/internal-http.ts";
import type { MutationIntent } from "../../../../packages/bff/http.ts";
import { uuid } from "../../../../packages/bff/service-contracts.ts";
import { dashboardJson } from "../../lib/dashboard-records.ts";
import { AccountViewError, profileKind, profileInput, ownProfile, contractPage, contractView, opaqueContractReference, type ProfileKind, type ProfileInput } from "../../lib/account-views.ts";
import type { DashboardSession } from "./dashboard-records.ts";
export type ViewSelection=Readonly<{type:'profile';kind:ProfileKind;write:boolean}|{type:'contracts';reference?:string;after?:string;limit:number}>;
export type AccountViewTicket=Readonly<{
  invocationId:string;accountId:string;sessionId:string;contextId:string;epoch:string;
  binding:DashboardSession['selected']['binding'];selection:ViewSelection;
  action:'READ_OWN_PROFILE'|'UPDATE_OWN_PROFILE'|'READ_OWN_CONTRACTS';expiresAt:number;
}>;
export type AccountViewPermit=Readonly<{ticket:AccountViewTicket;grantId:string;grantVersion:number}>;
export type AccountViewOptions=Readonly<{
  maxInFlight:number;
  profile?:Readonly<{origin:string;allowDisposableLoopback?:boolean}>;
  // No native participant list or browser participant authority exists yet.
  // This required, server-only port must supply reviewed stable opaque handles,
  // exact native participant evidence and source/receipt authority. No default.
  contracts?:Readonly<{
    read(permit:AccountViewPermit,budget:Budget):Promise<unknown>;
  }>;
  authority:Readonly<{
    assertCurrent():void;
    authorize(ticket:AccountViewTicket,budget:Budget):Promise<AccountViewPermit>;
    requireCurrent(permit:AccountViewPermit):void;
    credentials(permit:AccountViewPermit,budget:Budget):Promise<ServiceCredentials>;
    requireAssociation(permit:AccountViewPermit,native:unknown,budget:Budget):Promise<void>;
    requireDisclosure(permit:AccountViewPermit,budget:Budget):Promise<void>;
    requireCsrf(request:Request,permit:AccountViewPermit,budget:Budget):Promise<void>;
    begin(permit:AccountViewPermit,input:ProfileInput,budget:Budget):Promise<MutationIntent>;
  }>;
}>;
const json=(status:number,body:unknown)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export const accountViewFailure=(status=503)=>json(status,{code:({400:'INVALID_REQUEST',401:'SESSION_INVALID',403:'FORBIDDEN',404:'NOT_FOUND',409:'CONFLICT'} as Record<number,string>)[status]??'AUTH_UNAVAILABLE',...(status===503?{recovery:'PENDING'}:{})});
const local=(run:()=>void)=>{const v:unknown=run();if(v!==undefined){if(typeof(v as {then?:unknown})?.then==='function')void Promise.resolve(v).catch(()=>{});throw new AccountViewError();}};
function freeze<T>(value:T):T {if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
export function accountViewSelection(request:Request):ViewSelection {
  const url=new URL(request.url),p=url.pathname;
  const profile=/^\/api\/v1\/me\/profiles\/(WORKER|PUBLISHER)$/.exec(p);
  if(profile){if(!['GET','PUT'].includes(request.method)||url.search||(request.method==='GET'&&request.body))throw new AccountViewError(400);return Object.freeze({type:'profile',kind:profileKind(profile[1]),write:request.method==='PUT'});}
  const contract=/^\/api\/v1\/me\/contracts(?:\/([^/]+))?$/.exec(p);
  if(!contract||request.method!=='GET'||request.body)throw new AccountViewError(400);
  if(contract[1]){if(!opaqueContractReference(contract[1])||url.search)throw new AccountViewError(400);return Object.freeze({type:'contracts',reference:contract[1],limit:20});}
  for(const key of url.searchParams.keys())if(!['after','limit'].includes(key)||url.searchParams.getAll(key).length!==1)throw new AccountViewError(400);
  const raw=url.searchParams.get('limit')??'20',after=url.searchParams.get('after')??undefined;
  if(!/^[1-9][0-9]?$|^100$/.test(raw)||(after!==undefined&&!opaqueContractReference(after)))throw new AccountViewError(400);
  return Object.freeze({type:'contracts',limit:Number(raw),...(after?{after}:{})});
}
export function createAccountViews(options:AccountViewOptions,readSession:(request:Request,budget:Budget)=>Promise<DashboardSession>,origin:string,fetcher:typeof fetch=fetch) {
  if(!Number.isInteger(options.maxInFlight)||options.maxInFlight<1||options.maxInFlight>16)throw new AccountViewError();
  const authority=Object.freeze(Object.fromEntries(['assertCurrent','authorize','requireCurrent','credentials','requireAssociation','requireDisclosure','requireCsrf','begin'].map(key=>{
    const method=Reflect.get(options.authority,key);if(typeof method!=='function')throw new AccountViewError();return [key,method.bind(options.authority)];
  }))) as AccountViewOptions['authority'];
  const profile=options.profile?Object.freeze({...options.profile}):undefined;
  if(profile){const u=new URL(profile.origin);if(u.origin!==profile.origin||u.username||u.password||(u.protocol!=='https:'&&!(profile.allowDisposableLoopback&&u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))))throw new AccountViewError();}
  const contractRead=options.contracts?.read.bind(options.contracts);
  let active=0;
  return async(request:Request,deadline=performance.now()+5000):Promise<Response>=>{
    let selection:ViewSelection;
    try{selection=accountViewSelection(request);}catch{return accountViewFailure(400);}
    const supplied=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
    if((supplied!==null&&supplied!==origin)||(site!==null&&site!=='same-origin')||(request.method==='PUT'&&supplied!==origin))return accountViewFailure(403);
    if(active>=options.maxInFlight)return accountViewFailure();
    active++;
    const controller=new AbortController(),signal=AbortSignal.any([request.signal,controller.signal]),end=Math.min(deadline,performance.now()+5000);
    const budget:Budget={signal,remainingMs:()=>Math.max(0,end-performance.now()),assertCurrent(){if(signal.aborted||performance.now()>=end)throw new AccountViewError();local(authority.assertCurrent);}};
    let intent:MutationIntent|undefined,settled=false;
    let authoritativeSessionInvalid=false;
    const currentSession=async()=>{
      try{return await readSession(request,budget);}catch(error){
        if(error instanceof AccountViewError&&error.status===401)authoritativeSessionInvalid=true;
        throw error;
      }
    };
    const run=async()=>{
      try{
        budget.assertCurrent();
        const first=freeze(structuredClone(await currentSession()));budget.assertCurrent();
        if(!uuid(first.accountId)||!uuid(first.selected.sessionId)||first.selected.binding.application!=='MARKETPLACE')throw new AccountViewError();
        const ticket:AccountViewTicket=freeze({invocationId:randomUUID(),accountId:first.accountId,sessionId:first.selected.sessionId,contextId:first.selected.authenticatedContextId,epoch:first.selected.authenticatedEpoch,binding:structuredClone(first.selected.binding),selection,action:selection.type==='contracts'?'READ_OWN_CONTRACTS':selection.write?'UPDATE_OWN_PROFILE':'READ_OWN_PROFILE',expiresAt:Math.min(Date.now()+Math.floor(budget.remainingMs()),first.selected.accessExpiresAt,first.sessionExpiresAt)});
        const supplied=await authority.authorize(ticket,budget);budget.assertCurrent();
        if(!supplied||!isDeepStrictEqual(supplied.ticket,ticket)||!uuid(supplied.grantId)||!Number.isSafeInteger(supplied.grantVersion)||supplied.grantVersion<1)throw new AccountViewError();
        const permit=Object.freeze({ticket,grantId:supplied.grantId,grantVersion:supplied.grantVersion});
        const check=()=>{budget.assertCurrent();if(ticket.expiresAt<=Date.now())throw new AccountViewError();local(()=>authority.requireCurrent(permit));if(intent)local(intent.assertCurrent.bind(intent));};
        const session=async()=>{check();const latest=await currentSession();check();if(latest.accountId!==first.accountId||!isDeepStrictEqual(latest.selected,first.selected)||latest.sessionExpiresAt<ticket.expiresAt)throw new AccountViewError();};
        check();
        let native:unknown;
        if(selection.type==='profile'){
          if(!profile)throw new AccountViewError();
          let input:ProfileInput|undefined;
          if(selection.write){
            await authority.requireCsrf(request,permit,budget);check();
            if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')??'')||!request.body)throw new AccountViewError(400);
            let bytes=0;
            const body=request.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,stream){bytes+=chunk.byteLength;if(bytes>16384)throw new AccountViewError(400);stream.enqueue(chunk);}}));
            const content=await dashboardJson(new Response(body,{headers:{'content-type':'application/json','cache-control':'no-store'}}),signal).catch(()=>{throw new AccountViewError(400);});
            input=profileInput(content);check();
          }
          const c=await authority.credentials(permit,budget);check();
          if(c.authorization!=='Bearer '+first.selected.accessToken||!/^Bearer [\x21-\x7e]{1,4096}$/.test(c.authorization)||(c.serviceAssertion!==undefined&&!/^[\x21-\x7e]{1,8192}$/.test(c.serviceAssertion)))throw new AccountViewError();
          const credentials=Object.freeze({...c});
          if(input){const entered=await authority.begin(permit,input,budget);intent=Object.freeze({assertCurrent:entered.assertCurrent.bind(entered),confirmed:entered.confirmed.bind(entered),uncertain:entered.uncertain.bind(entered)});check();}
          await session();check();
          const response=await fetcher(profile.origin+'/internal/v1/users/me/profiles/'+selection.kind,{method:selection.write?'PUT':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal,headers:{accept:'application/json','accept-encoding':'identity',authorization:credentials.authorization,...(credentials.serviceAssertion?{'x-service-assertion':credentials.serviceAssertion}:{}),...(input?{'content-type':'application/json'}:{})},...(input?{body:JSON.stringify(input)}:{})});
          check();
          if(response.status!==200){
            // Only the separately verified native session boundary may classify
            // user 401. Unclassified/service proof 401/403 stay unavailable.
            await authority.requireDisclosure(permit,budget);await session();check();
            if([404,409].includes(response.status)&&(!selection.write||response.status===409))throw new AccountViewError(response.status);
            throw new AccountViewError();
          }
          native=await dashboardJson(response,signal);check();
          if(!native||typeof native!=='object'||(native as {accountId?:unknown}).accountId!==ticket.accountId)throw new AccountViewError();
        }else{
          if(!contractRead)throw new AccountViewError();
          try{native=await contractRead(permit,budget);}catch(error){
            check();await authority.requireDisclosure(permit,budget);await session();check();throw error;
          }
          check();
          const rows=selection.reference?[native]:(native as {items?:unknown})?.items;
          if(!Array.isArray(rows)||rows.length>selection.limit)throw new AccountViewError();
          for(const row of rows){if(!row||typeof row!=='object'||!uuid(row.assignmentId)||!uuid(row.contractId)||!uuid(row.workerAccountId)||!uuid(row.publisherAccountId)||![row.workerAccountId,row.publisherAccountId].includes(ticket.accountId))throw new AccountViewError();}
        }
        native=freeze(structuredClone(native));
        await authority.requireAssociation(permit,native,budget);check();
        let result:unknown;
        try{result=selection.type==='profile'?ownProfile(native,selection.kind,true):selection.reference?contractView(native,true):contractPage(native,selection.limit,true);}catch{throw new AccountViewError();}
        if(selection.type==='contracts'&&selection.reference&&(result as {reference:string}).reference!==selection.reference)throw new AccountViewError();
        await authority.requireDisclosure(permit,budget);await session();check();
        if(intent){await intent.confirmed();settled=true;check();}
        return json(200,result);
      }catch(error){
        if(intent&&!settled){try{await intent.uncertain();}catch{/* Preserve the original durable intent. */}}
        return accountViewFailure(error instanceof AccountViewError&&[400,401,403,404,409].includes(error.status)&&(error.status!==401||authoritativeSessionInvalid)?error.status:503);
      }
    };
    let timer:ReturnType<typeof setTimeout>|undefined;
    const work=run();void work.then(()=>{active--;},()=>{active--;});
    try{return await Promise.race([work,new Promise<Response>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(accountViewFailure());},Math.max(1,end-performance.now()));})]);}
    finally{clearTimeout(timer);controller.abort();}
  };
}
