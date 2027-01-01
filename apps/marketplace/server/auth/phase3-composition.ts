import 'server-only';
import type {Pool} from 'pg';
import {PostgresPreauthContext,createPreauthContextHandler,isOpaqueContextId,type PreauthOptions} from './postgres-preauth-context.ts';
import {createAuthHandlers} from './http.ts';
import {createBrowserAccountHandler,type BrowserAccountPorts} from './account-http.ts';
import type {Binding,Dependencies} from './ports.ts';
import type {BffDependencies} from '../../../../packages/bff/http.ts';
import {readBffPhase3Config,type BffPhase3Config} from './phase3-config.ts';
import type {Phase3ProofIssuer} from './phase3-proof.ts';
import {localBootstrapRequest} from './local-bootstrap-request.ts';
// Explicit host entry point; importing it never installs bindings or provisions
// keys, roles, grants or restore authority. Flags alone still cannot activate.
export {installLocalAcceptingBffHost} from './local-host.ts';
const json=(status:number,code:string)=>Response.json({code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export const phase3Cookies=Object.freeze({session:'gigzlk-session',recovery:'__Host-gigzlk-recovery'});
export interface Phase3Delivery {
  // Persist exact encrypted active selection + pending delivery association first.
  // No plaintext credential or selector in reconciliation records. Lost commit ACK
  // throws; caller never writes cookies or reports success on uncertainty.
  prepare(binding:Binding):Promise<Readonly<{sessionSelector:string;recoverySelector:string;expiresAt:number}>>;
  // Existing opaque cookie pair -> exact pending durable association, independently
  // check session/epoch/disclosure, then conditionally confirm receipt. No rebind.
  confirm(request:Request):Promise<void>;
}
export interface Phase3BffBindings {
  preauthPool:Pool;
  preauthOptions:PreauthOptions;
  assertCurrent():void; // Independent protected restore epoch, not restored DB state.
  requireRoles():Promise<void>; // Real restricted LOGIN/ACL/schema checks, not a flag.
  classify(request:Request):Promise<'PREAUTH'|'AUTHENTICATED'|'QUARANTINED'>;
  authenticatedContext(request:Request):Promise<Response>;
  proofs:Phase3ProofIssuer;
  // Factories are PER INVOCATION: no mutable global request/credential/evidence slot.
  auth?(request:Request,proofs:Phase3ProofIssuer):Promise<Readonly<{dependencies:Dependencies;delivery:Phase3Delivery}>>;
  accounts?(request:Request,proofs:Phase3ProofIssuer):Promise<BrowserAccountPorts>;
  business?():Promise<BffDependencies>;
  dashboardRead?(request:Request,deadline?:number):Promise<Response>;
  accountViewsRead?(request:Request,deadline?:number):Promise<Response>;
  requireReceiver?(action:string):Promise<void>; // Missing reset/mail binding denies.
}
function local(run:()=>void){const value:unknown=run();if(value!==undefined){if(typeof(value as {then?:unknown})?.then==='function')void Promise.resolve(value).catch(()=>{});throw Error('Current authority required');}}
function guarded<T extends object>(target:T,check:()=>void):T{return new Proxy(target,{get(object,key){const value=Reflect.get(object,key);if(typeof value!=='function')return value;return(...args:unknown[])=>{local(check);const result=Reflect.apply(value,object,args);if(result&&typeof result.then==='function')return Promise.resolve(result).then(value=>{local(check);return value;});local(check);return result;};}});}
export function createPhase3Bff(config:BffPhase3Config,bindings?:Phase3BffBindings){
  // Shared store used directly; no parallel context implementation or startup DDL.
  const store=config.enabled&&bindings?new PostgresPreauthContext(bindings.preauthPool,bindings.preauthOptions):undefined;
  const bootstrap=createPreauthContextHandler(store);
  const originAllowed=(request:Request)=>{const supplied=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');return(supplied===null||supplied===config.origin)&&(site===null||site==='same-origin');};
  const gate=async()=>{if(!config.enabled||!bindings||!store||bindings.preauthOptions.origin!==config.origin)throw Error('Unavailable');local(bindings.assertCurrent.bind(bindings));await bindings.requireRoles();local(bindings.assertCurrent.bind(bindings));store.assertReady();return bindings;};
  return Object.freeze({
    enabled:config.enabled,
    async dashboard(request:Request,view:'dashboard'|'accountViews'='dashboard'){
      const controller=new AbortController(),deadline=performance.now()+5000;
      const unavailable=()=>Response.json({code:'AUTH_UNAVAILABLE',recovery:'PENDING'},{status:503,headers:{'Cache-Control':'no-store'}});
      let timer:ReturnType<typeof setTimeout>|undefined;
      try{return await Promise.race([(async()=>{try{
        if(!originAllowed(request))return json(403,'FORBIDDEN');
        const b=await gate();const read=view==='accountViews'?b.accountViewsRead:b.dashboardRead;if(controller.signal.aborted||!read)return unavailable();
        const result=await read.call(b,new Request(request,{signal:AbortSignal.any([request.signal,controller.signal])}),deadline);
        local(b.assertCurrent.bind(b));return controller.signal.aborted||performance.now()>=deadline?unavailable():result;
      }catch{return unavailable();}})(),new Promise<Response>(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(unavailable());},5000);})]);}
      finally{clearTimeout(timer);controller.abort();}
    },
    async context(request:Request){try{
      if(request.method!=='GET')return json(405,'METHOD_NOT_ALLOWED');if(!originAllowed(request))return json(403,'ORIGIN_DENIED');
      const url=new URL(request.url);if(url.pathname!=='/api/v1/client-context'||url.search||request.body)return json(400,'INVALID_REQUEST');
      const b=await gate();const kind=await b.classify(request);local(b.assertCurrent.bind(b));
      if(kind==='QUARANTINED')return json(503,'AUTH_UNAVAILABLE');
      if(kind==='AUTHENTICATED'){
        const result=await b.authenticatedContext(request);local(b.assertCurrent.bind(b));
        if(result.status!==200)return json(result.status===401?401:result.status===403?403:503,result.status===401?'SESSION_INVALID':result.status===403?'FORBIDDEN':'AUTH_UNAVAILABLE');
        const body=await result.json();if(!body||Object.keys(body).length!==1||!isOpaqueContextId(body.csrfToken))throw Error('Invalid context projection');
        return Response.json({csrfToken:body.csrfToken},{headers:{'Cache-Control':'no-store'}});
      }
      // Confirmation/recovery never allocates when a first cookie was not received.
      const mode=request.headers.get('x-gigzlk-context-mode');
      if(mode!==null&&!['bootstrap','confirm','reconcile'].includes(mode))return json(400,'INVALID_REQUEST');
      if(mode==='confirm'||mode==='reconcile'){
        const matches=(request.headers.get('cookie')??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith('gigzlk-preauth='));
        if(matches.length!==1||!isOpaqueContextId(matches[0].slice('gigzlk-preauth='.length)))return json(503,'AUTH_UNAVAILABLE');
      }
      const response=await bootstrap(localBootstrapRequest(request));local(b.assertCurrent.bind(b));return response;
    }catch{return json(503,'AUTH_UNAVAILABLE');}},
    async account(request:Request,action:Parameters<ReturnType<typeof createBrowserAccountHandler>>[1]){try{
      const b=await gate();if(!b.accounts)return json(503,'AUTH_UNAVAILABLE');
      if(!b.requireReceiver)return json(503,'AUTH_UNAVAILABLE');await b.requireReceiver(action);
      const ports=await b.accounts(request,b.proofs);local(b.assertCurrent.bind(b));
      const guarded:BrowserAccountPorts={
        async admit(req,kind){local(b.assertCurrent.bind(b));const grant=await ports.admit(req,kind);local(b.assertCurrent.bind(b));return {
          assertCurrent(){local(b.assertCurrent.bind(b));local(grant.assertCurrent.bind(grant));},
          async requireCsrf(req){await grant.requireCsrf(req);local(b.assertCurrent.bind(b));},
          async begin(input){const intent=await grant.begin(input);return {
            assertCurrent(){local(b.assertCurrent.bind(b));local(intent.assertCurrent.bind(intent));},
            async confirmed(){await intent.confirmed();local(b.assertCurrent.bind(b));},
            uncertain:()=>intent.uncertain(),
          };},
        };},
        async execute(kind,input,signal){local(b.assertCurrent.bind(b));const result=await ports.execute(kind,input,signal);local(b.assertCurrent.bind(b));return result;},
      };
      return createBrowserAccountHandler(config.origin,guarded)(request,action);
    }catch{return json(503,'AUTH_UNAVAILABLE');}},
    async auth(request:Request,action:'login'|'logout'|'session'){try{
      if(!originAllowed(request))return json(403,'ORIGIN_DENIED');
      const b=await gate();if(!b.auth)return json(503,'AUTH_UNAVAILABLE');
      const raw=await b.auth(request,b.proofs);local(b.assertCurrent.bind(b));
      const scope={delivery:raw.delivery,dependencies:{...raw.dependencies,
        ...(raw.dependencies.profileFacts?{profileFacts:guarded(raw.dependencies.profileFacts,b.assertCurrent.bind(b))}:{}),
          authority:guarded(raw.dependencies.authority,b.assertCurrent.bind(b)),store:guarded(raw.dependencies.store,b.assertCurrent.bind(b)),auth:guarded(raw.dependencies.auth,b.assertCurrent.bind(b))}};
      if(action==='session'){if(request.method!=='GET')return json(405,'METHOD_NOT_ALLOWED');await scope.delivery.confirm(request);local(b.assertCurrent.bind(b));const result=await createAuthHandlers(scope.dependencies,config.origin).session(request);local(b.assertCurrent.bind(b));return result;}
      if(action==='logout'){const result=await createAuthHandlers(scope.dependencies,config.origin).logout(request);local(b.assertCurrent.bind(b));return result;}
      if(request.method!=='POST'||request.headers.get('origin')!==config.origin||![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))return json(request.method!=='POST'?405:403,request.method!=='POST'?'METHOD_NOT_ALLOWED':'ORIGIN_DENIED');
      // Observe only THIS invocation's confirmed activation; never interpret the
      // legacy AUTH_DELIVERY_NOT_ENABLED code alone as a committed credential.
      let activated:Binding|undefined,sessionExpiresAt=0;
      const original=scope.dependencies.store;
      const custody=new Proxy(original,{get(target,key){if(key==='activate')return async(...args:Parameters<typeof original.activate>)=>{const result=await original.activate(...args);if(result==='COMMITTED'){activated=Object.freeze({...args[0],admission:Object.freeze({...args[0].admission})});sessionExpiresAt=args[1].sessionExpiresAt;}return result;};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;}});
      const handlers=createAuthHandlers({...scope.dependencies,store:custody},config.origin);
      const response=await handlers.login(request);const result=await response.clone().json();
      local(b.assertCurrent.bind(b));if(!activated||response.status!==503||result.code!=='AUTH_DELIVERY_NOT_ENABLED')return response;
      local(b.assertCurrent.bind(b));const pending=await scope.delivery.prepare(activated);local(b.assertCurrent.bind(b));
      if(!isOpaqueContextId(pending.sessionSelector)||!isOpaqueContextId(pending.recoverySelector)||!Number.isSafeInteger(pending.expiresAt)||pending.expiresAt<=scope.dependencies.now()||pending.expiresAt>sessionExpiresAt)throw Error('Delivery unavailable');
      const next=json(202,'SIGN_IN_COOKIE_PENDING'),expiry=new Date(pending.expiresAt).toUTCString();
      next.headers.append('Set-Cookie',`${phase3Cookies.session}=${pending.sessionSelector}; Path=/; HttpOnly; Secure; SameSite=Lax; Expires=${expiry}`);
      next.headers.append('Set-Cookie',`${phase3Cookies.recovery}=${pending.recoverySelector}; Path=/; HttpOnly; Secure; SameSite=Strict; Expires=${expiry}`);
      return next;
    }catch{return json(503,'AUTH_UNAVAILABLE');}},
    async business(){const b=await gate();if(!b.business)throw Error('Unavailable');const deps=await b.business();local(b.assertCurrent.bind(b));return Object.freeze({...deps,assertReady(){local(b.assertCurrent.bind(b));local(deps.assertReady.bind(deps));}});},
  });
}
// Explicit server-host installation only. Flags cannot manufacture DB/receiver/
// key/role/restore bindings. Missing host stays denied, including on opted-in dev.
const hostKey=Symbol.for('gigzlk.bff.phase3-host.v1');
type HostState={host?:Phase3BffBindings;cached?:ReturnType<typeof createPhase3Bff>};
const hostRuntime=globalThis as typeof globalThis&{[hostKey]?:HostState};
const hostState=()=>hostRuntime[hostKey]??=Object.seal({host:undefined,cached:undefined});
export function installPhase3BffBindings(bindings:Phase3BffBindings){const state=hostState();if(state.host||!readBffPhase3Config().enabled)throw Error('Phase3 installation denied');state.host=Object.freeze({...bindings});state.cached=undefined;}
export function phase3Bff(){const config=readBffPhase3Config();if(!config.enabled)return createPhase3Bff(config);const state=hostState();return state.cached??=createPhase3Bff(config,state.host);}
