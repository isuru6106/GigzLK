import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createLearningDelegationBridge, learningAssociationSchema, learningCustodySchema, learningTicketSchema, learningLocalControlSchema,
  type LearningBridgePorts, type LearningBridgeSettings, type LearningLocalControl, type LearningRetainedAssociation, type LearningVerifiedInvocation } from './delegation-bridge';
import type { LearningCallerRegistration, LearningReadAdmission, LearningReadTarget } from './auth-read-authority';
import type { LearningReadAction } from './read-host';
import { localCheck, reviewedGate } from './runtime-boundary';

// Structural boundary to Auth's #426 registry. No cross-service source imports,
// runtime-module coupling, fallback signature parser or new wire format.
export interface RegisteredLearningOwner {
  verifyInvocation(token:string,receiverId:string):Readonly<object>;
  describeInvocation(proof:Readonly<object>):unknown;
  authorize(proof:Readonly<object>,target:Readonly<LearningReadTarget & {learnerId:string;sessionId:string}>,signal?:AbortSignal):Promise<Readonly<object>>;
  awaitAuthorizationSettlement(proof:Readonly<object>):Promise<void>;
  requireCurrent(proof:Readonly<object>,action:LearningReadAction):void;
}
export interface RegisteredLearningBindings {
  // Atomic durable replay and original retained association, never an issuer or
  // a lookup-missing->replacement fallback. Must honor the supplied signal.
  consumeInvocation(invocation:LearningVerifiedInvocation,target:LearningReadTarget,signal:AbortSignal):Promise<unknown>;
  readCustody(association:Readonly<LearningRetainedAssociation>,signal:AbortSignal):Promise<unknown>;
  readLocalControl():unknown;
  assertIndependentCurrent(control:Readonly<LearningLocalControl>):void;
  requireCurrent(association:Readonly<LearningRetainedAssociation>,action:LearningReadAction,control:Readonly<LearningLocalControl>):void;
}
export type RegisteredLearningOptions=Readonly<{registration:LearningCallerRegistration;owner:RegisteredLearningOwner;bindings:RegisteredLearningBindings;maxInFlight:number;maxRetained:number}>;
const unavailable=()=>new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});
const summary=z.object({invocation:z.object({issuer:z.string(),jti:z.string().regex(/^[0-9a-f]{32}$/),issuedAt:z.number().int().nonnegative(),expiresAt:z.number().int().positive()}).strict(),registration:learningTicketSchema.shape.registration}).strict();
function frozen<T>(v:T):T {if(v&&typeof v==='object'){for(const child of Object.values(v))frozen(child);Object.freeze(v);}return v;}
function synchronous<T>(v:T):T {if(v&&typeof(v as {then?:unknown}).then==='function'){void Promise.resolve(v).catch(()=>{});throw unavailable();}return v;}
// Auth and Learning use independent Nest installs. Normalize only the fixed
// errors of trusted registry methods; arbitrary upstream 401s stay unavailable.
function project(error:unknown,nativeSession=false):HttpException {
  try{if(error instanceof Error&&'getStatus'in error&&typeof error.getStatus==='function'&&'getResponse'in error&&typeof error.getResponse==='function'){
    const status:unknown=error.getStatus(),body:unknown=error.getResponse(),code=body&&typeof body==='object'&&'code'in body?body.code:undefined;
    if((status===403&&code==='FORBIDDEN')||(status===404&&code==='NOT_FOUND')||(nativeSession&&status===401&&code==='SESSION_INVALID'))return new HttpException({code},status as number);
  }}catch{/* fixed unavailable below */}return unavailable();
}
function small(value:unknown,max:number){try{if(Buffer.byteLength(JSON.stringify(value))>max)throw unavailable();}catch{throw unavailable();}}
type Entry={proof:Readonly<object>;invocation:LearningVerifiedInvocation;end:number;state:'VERIFIED'|'CONSUMING'|'AUTHORIZED'|'UNCERTAIN';association?:Readonly<LearningRetainedAssociation>;authorization?:Readonly<object>};

export function createRegisteredLearningBridgePorts(env:NodeJS.ProcessEnv=process.env,options?:RegisteredLearningOptions):LearningBridgePorts {
  if(!options||env.DOMAIN_ATTACHMENT_READY!=='True')throw unavailable();
  const {preflightMs,...raw}=options.registration??{};
  let reg:z.infer<typeof learningTicketSchema.shape.registration>;
  try{reg=frozen(learningTicketSchema.shape.registration.parse(raw));}catch{throw unavailable();}
  if(!Number.isInteger(preflightMs)||preflightMs<1||preflightMs>3000||!Number.isInteger(options.maxInFlight)||options.maxInFlight<1||options.maxInFlight>32||!Number.isInteger(options.maxRetained)||options.maxRetained<1||options.maxRetained>1024)throw unavailable();
  const owner=options.owner,b=options.bindings;
  if(!owner||['verifyInvocation','describeInvocation','authorize','awaitAuthorizationSettlement','requireCurrent'].some(k=>typeof Reflect.get(owner,k)!=='function')||!b||['consumeInvocation','readCustody','readLocalControl','assertIndependentCurrent','requireCurrent'].some(k=>typeof Reflect.get(b,k)!=='function'))throw unavailable();
  const p={verify:owner.verifyInvocation.bind(owner),describe:owner.describeInvocation.bind(owner),authorize:owner.authorize.bind(owner),settle:owner.awaitAuthorizationSettlement.bind(owner),ownerCurrent:owner.requireCurrent.bind(owner),
    consume:b.consumeInvocation.bind(b),custody:b.readCustody.bind(b),control:b.readLocalControl.bind(b),independent:b.assertIndependentCurrent.bind(b),resource:b.requireCurrent.bind(b)};
  let reviewed:()=>void;try{reviewed=reviewedGate(env,()=>{});}catch{throw unavailable();}
  let disabled=false;const gate=()=>{if(env.DOMAIN_ATTACHMENT_READY!=='True')disabled=true;if(disabled)throw unavailable();try{reviewed();}catch{throw unavailable();}};gate();
  const maxInFlight=options.maxInFlight,maxRetained=options.maxRetained,entries=new Map<string,Entry>();let inFlight=0;
  const describe=(e:Entry)=>{gate();try{
    const d=frozen(summary.parse(synchronous(p.describe(e.proof))));if(!isDeepStrictEqual(d.registration,reg)||!isDeepStrictEqual(d.invocation,e.invocation))throw unavailable();
  }catch(error){throw project(error);}};
  const current=(a:Readonly<LearningRetainedAssociation>,action:LearningReadAction)=>{
    const e=entries.get(a.ticket.invocationId);if(!e||e.state!=='AUTHORIZED'||!e.authorization||!isDeepStrictEqual(a,e.association)||!a.ticket.actions.includes(action))throw unavailable();
    describe(e);try{localCheck(()=>p.ownerCurrent(e.authorization!,action));}catch(error){throw project(error,true);}return e;
  };
  const control=(value?:unknown):LearningLocalControl=>{
    gate();try{const raw=value===undefined?p.control():value;if(raw&&typeof(raw as {then?:unknown}).then==='function'){void Promise.resolve(raw).catch(()=>{});throw unavailable();}
      const c=frozen(learningLocalControlSchema.parse(raw)),now=Date.now();
      if(c.restoreEpoch!==reg.restoreEpoch||c.issuedAt>now||c.expiresAt<=now||now-c.issuedAt>30000||c.expiresAt-c.issuedAt>30000)throw unavailable();
      localCheck(()=>p.independent(c));if(c.expiresAt<=Date.now())throw unavailable();return c;
    }catch{throw unavailable();}
  };
  const resource=(a:Readonly<LearningRetainedAssociation>,action:LearningReadAction,supplied?:Readonly<LearningLocalControl>)=>{
    const e=current(a,action),c=control(supplied);try{localCheck(()=>p.resource(a,action,c));}catch(error){throw project(error);}
    current(a,action);control(c);return e;
  };
  const bounded=async<T>(e:Entry,outer:AbortSignal,run:(signal:AbortSignal)=>Promise<T>):Promise<T>=>{
    if(inFlight>=maxInFlight||outer.aborted||performance.now()>=e.end)throw unavailable();inFlight++;
    const abort=new AbortController(),signal=AbortSignal.any([outer,abort.signal]),timer=setTimeout(()=>abort.abort(),Math.max(1,Math.floor(e.end-performance.now())));
    const work=(async()=>{signal.throwIfAborted();const result=await run(signal);signal.throwIfAborted();return result;})();
    void work.then(()=>{inFlight--;},()=>{inFlight--;});
    try{return await new Promise<T>((resolve,reject)=>{const stop=()=>reject(unavailable());work.then(v=>{signal.removeEventListener('abort',stop);resolve(v);},error=>{signal.removeEventListener('abort',stop);reject(project(error,true));});if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});}
    catch(error){e.state='UNCERTAIN';throw project(error,true);}finally{clearTimeout(timer);abort.abort();}
  };
  return Object.freeze<LearningBridgePorts>({
    verifyServiceAssertion(token,expected){
      gate();if(!isDeepStrictEqual(expected,{issuer:reg.issuer,subject:reg.subject,audience:reg.audience})||entries.size>=maxRetained)throw unavailable();
      try{const proof=synchronous(p.verify(token,reg.id)),d=frozen(summary.parse(synchronous(p.describe(proof))));
        if(!isDeepStrictEqual(d.registration,reg)||entries.has(d.invocation.jti))throw unavailable();
        const e:Entry={proof,invocation:d.invocation,end:performance.now()+preflightMs,state:'VERIFIED'};entries.set(d.invocation.jti,e);return d.invocation;
      }catch{throw unavailable();}
    },
    async consumeInvocation(invocation,target,outer){
      gate();const e=entries.get(invocation.jti);if(!e||e.state!=='VERIFIED'||!isDeepStrictEqual(e.invocation,invocation))throw unavailable();e.state='CONSUMING';
      return bounded(e,outer,async signal=>{describe(e);let value:unknown;
        try{value=await p.consume(e.invocation,frozen({...target,actions:[...target.actions]}),signal);}catch(error){throw project(error);}
        small(value,16384);const a=frozen(learningAssociationSchema.parse(value)),t=a.ticket;e.association=a;signal.throwIfAborted();describe(e);
        if(!isDeepStrictEqual(t.registration,reg)||t.invocationId!==e.invocation.jti||t.method!==target.method||t.path!==target.path||t.courseId!==target.courseId||!isDeepStrictEqual(t.actions,target.actions)||
          t.binding.callerIssuer!==reg.issuer||t.binding.serviceAudience!==reg.authAudience||t.issuedAt<e.invocation.issuedAt*1000||t.issuedAt>Date.now()||t.expiresAt<=Date.now()||t.expiresAt-t.issuedAt>30000||t.expiresAt>t.accessExpiresAt||t.expiresAt>t.sessionExpiresAt)throw unavailable();
        try{try{e.authorization=await p.authorize(e.proof,frozen({...target,actions:[...target.actions],learnerId:t.learnerId,sessionId:t.sessionId}),signal);}finally{try{await p.settle(e.proof);}catch{disabled=true;throw unavailable();}}}catch(error){throw project(error,true);}
        signal.throwIfAborted();describe(e);e.state='AUTHORIZED';for(const action of t.actions)resource(a,action);return a;
      });
    },
    async readCustody(association,outer){
      const e=resource(association,'DISCLOSE');return bounded(e,outer,async signal=>{
        let value:unknown;try{value=await p.custody(association,signal);}catch(error){throw project(error);}
        small(value,32768);const c=frozen(learningCustodySchema.parse(value));signal.throwIfAborted();
        const t=association.ticket;if(!isDeepStrictEqual(c.binding,t.binding)||c.authenticatedContextId!==t.authenticatedContextId||c.authenticatedEpoch!==t.authenticatedEpoch||c.learnerId!==t.learnerId||c.sessionId!==t.sessionId||c.accessExpiresAt!==t.accessExpiresAt||c.sessionExpiresAt!==t.sessionExpiresAt)throw unavailable();
        for(const action of t.actions)resource(association,action);return c;
      });
    },
    readLocalControl(){return control();},
    assertIndependentCurrent(value){control(value);},
    requireCurrent(association,action,value){resource(association,action,value);},
  });
}

// Explicit opt-in wrapper preserves fixed owner 403/404 and projects invalid
// service proofs to unavailable. Normal startup imports neither factory.
export function createRegisteredLearningAdmission(env:NodeJS.ProcessEnv,options:RegisteredLearningOptions,settings:LearningBridgeSettings):LearningReadAdmission {
  const ports=createRegisteredLearningBridgePorts(env,options);
  const bridge=createLearningDelegationBridge(env,options.registration,settings,ports);
  return Object.freeze<LearningReadAdmission>({assertCurrent:bridge.assertCurrent,
    async admit(...args){try{return await bridge.admit(...args);}catch(error){throw project(error,true);}},
    requireCurrent(...args){try{bridge.requireCurrent(...args);}catch(error){throw project(error,true);}},
  });
}
