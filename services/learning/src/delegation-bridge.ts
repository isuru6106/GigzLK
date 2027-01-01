import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { localCheck, reviewedGate } from './runtime-boundary';
import type { LearningCallerRegistration, LearningReadAdmission, LearningReadEvidence, LearningReadTarget } from './auth-read-authority';
import type { LearningReadAction } from './read-host';
const ref=z.string().regex(/^[\x21-\x7e]{1,255}$/),id=z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const integer=z.number().int().safe().nonnegative(),positive=integer.min(1),actions=z.array(z.enum(['READ','READ_PROGRESS','DISCLOSE'])).length(2);
const binding=z.object({callerIssuer:ref,serviceAudience:ref,application:z.literal('MARKETPLACE'),contextBinding:ref,operationId:ref,bffEpoch:ref,
  selectionGeneration:integer,operationFence:integer,admission:z.object({namespaceId:ref,epoch:ref,attemptComponent:ref,attemptId:ref}).strict()}).strict();
const registration=z.object({id:ref,version:positive,issuer:ref,subject:ref,audience:ref,authAudience:ref,callerScope:ref,restoreEpoch:id}).strict();
export const learningTicketSchema=z.object({invocationId:z.string().regex(/^[0-9a-f]{32}$/),registration,binding,
  authenticatedContextId:ref,authenticatedEpoch:ref,method:z.literal('GET'),path:ref,courseId:id,actions,learnerId:id,sessionId:id,
  accessExpiresAt:positive,sessionExpiresAt:positive,issuedAt:integer,expiresAt:positive}).strict();
export const learningAssociationSchema=z.object({ticket:learningTicketSchema,delegationId:ref,delegationVersion:positive}).strict();
export type LearningRetainedAssociation=z.infer<typeof learningAssociationSchema>;
export const learningCustodySchema=z.object({binding,authenticatedContextId:ref,authenticatedEpoch:ref,learnerId:id,sessionId:id,
  state:z.literal('ENABLED'),accessToken:z.string().regex(/^[\x21-\x7e]{1,16384}$/),accessExpiresAt:positive,sessionExpiresAt:positive}).strict();
const controlSchema=z.object({authorityId:ref,restoreEpoch:id,revision:positive,issuedAt:integer,expiresAt:positive,state:z.literal('CURRENT')}).strict();
export const learningLocalControlSchema=controlSchema;
export type LearningLocalControl=z.infer<typeof controlSchema>;
export type LearningVerifiedInvocation=Readonly<{issuer:string;jti:string;issuedAt:number;expiresAt:number}>;
export interface LearningBridgePorts {
  // MUST call Auth's validateServiceAssertion with the exact trusted registration
  // and current public keys. This is a trusted host function, not a claims parser.
  verifyServiceAssertion(token:string,expected:Readonly<{issuer:string;subject:string;audience:string}>):LearningVerifiedInvocation;
  // Atomically consume once and return original independently authorized binding.
  consumeInvocation(invocation:LearningVerifiedInvocation,target:LearningReadTarget,signal:AbortSignal):Promise<unknown>;
  readCustody(association:Readonly<LearningRetainedAssociation>,signal:AbortSignal):Promise<unknown>;
  readLocalControl():unknown;
  // Independent protected source checks current revision/epoch, not self-attestation
  // of the supplied application snapshot. All local ports must return void, no IO.
  assertIndependentCurrent(control:Readonly<LearningLocalControl>):void;
  requireCurrent(association:Readonly<LearningRetainedAssociation>,action:LearningReadAction,control:Readonly<LearningLocalControl>):void;
}
export type LearningBridgeSettings=Readonly<{authorityId:string;maxControlAgeMs:number;maxInFlight:number;maxRetained:number}>;
const unavailable=()=>new ServiceUnavailableException({code:'AUTH_UNAVAILABLE'});
const invalid=()=>new HttpException({code:'SERVICE_AUTH_INVALID'},401);
// Only fixed, trusted local authority outcomes survive projection. Provider
// messages and unclassified/service-auth errors never become user invalidity.
function authorityError(error:unknown):HttpException {
  if(error instanceof HttpException){const body=error.getResponse(),code=body&&typeof body==='object'&&'code'in body?body.code:undefined;
    if((error.getStatus()===403&&code==='FORBIDDEN')||(error.getStatus()===404&&code==='NOT_FOUND')||(error.getStatus()===401&&code==='SESSION_INVALID'))return new HttpException({code},error.getStatus());}
  return unavailable();
}
function synchronous<T>(value:T):T { if(value&&typeof (value as {then?:unknown}).then==='function'){void Promise.resolve(value).catch(()=>{});throw unavailable();}return value; }
function freeze<T>(value:T):Readonly<T>{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
export function createLearningDelegationBridge(env:NodeJS.ProcessEnv,input:LearningCallerRegistration,config:LearningBridgeSettings,ports:LearningBridgePorts):LearningReadAdmission {
  if(!ports||['verifyServiceAssertion','consumeInvocation','readCustody','readLocalControl','assertIndependentCurrent','requireCurrent'].some(k=>typeof ports[k as keyof LearningBridgePorts]!=='function'))throw unavailable();
  const r=freeze({...input}),s=freeze({...config});
  const {preflightMs,...reg}=r;if(!registration.safeParse(reg).success)throw unavailable();
  if(!Number.isSafeInteger(preflightMs)||preflightMs<1||preflightMs>3000||r.audience===r.authAudience||!ref.safeParse(s.authorityId).success||
    !Number.isSafeInteger(s.maxControlAgeMs)||s.maxControlAgeMs<1||s.maxControlAgeMs>30000||
    !Number.isSafeInteger(s.maxInFlight)||s.maxInFlight<1||s.maxInFlight>32||!Number.isSafeInteger(s.maxRetained)||s.maxRetained<1||s.maxRetained>1024)throw unavailable();
  // Capture function ownership; no mutable shared per-request context.
  const p={verify:ports.verifyServiceAssertion.bind(ports),consume:ports.consumeInvocation.bind(ports),custody:ports.readCustody.bind(ports),
    control:ports.readLocalControl.bind(ports),independent:ports.assertIndependentCurrent.bind(ports),require:ports.requireCurrent.bind(ports)};
  let highWater=0,inFlight=0;const retained=new Map<string,Readonly<LearningRetainedAssociation>>();
  const current=()=>{try{const c=freeze(controlSchema.parse(synchronous(p.control()))),now=Date.now();
    if(c.authorityId!==s.authorityId||c.restoreEpoch!==r.restoreEpoch||c.revision<highWater||c.issuedAt>now||c.expiresAt<=now||now-c.issuedAt>s.maxControlAgeMs||c.expiresAt-c.issuedAt>s.maxControlAgeMs)throw unavailable();
    localCheck(()=>p.independent(c));highWater=c.revision;return c;
  }catch{throw unavailable();}};
  const gate=reviewedGate(env,()=>{current();});gate();
  const check=(a:Readonly<LearningRetainedAssociation>,action:LearningReadAction)=>{
    gate();const c=current(),now=Date.now();if(a.ticket.expiresAt<=now||a.ticket.accessExpiresAt<=now||a.ticket.sessionExpiresAt<=now||!a.ticket.actions.includes(action))throw unavailable();
    try{localCheck(()=>p.require(a,action,c));}catch(error){throw authorityError(error);}current();if(a.ticket.expiresAt<=Date.now())throw unavailable();
  };
  return Object.freeze({assertCurrent:gate,
    async admit(request:unknown,target:LearningReadTarget,outer:AbortSignal){
      gate();if(outer.aborted)throw unavailable();
      try{target=freeze(z.object({method:z.literal('GET'),path:ref,courseId:id,actions}).strict().parse(target));}catch{throw unavailable();}
      const progress=target.path==='/api/v1/learning/courses/'+target.courseId+'/progress';
      if((!progress&&target.path!=='/api/v1/learning/courses/'+target.courseId)||!isDeepStrictEqual(target.actions,[progress?'READ_PROGRESS':'READ','DISCLOSE']))throw unavailable();
      for(const [key,a]of retained)if(a.ticket.expiresAt<=Date.now())retained.delete(key);
      if(inFlight>=s.maxInFlight||retained.size+inFlight>=s.maxRetained)throw unavailable();
      const req=request as {method?:unknown;url?:unknown;rawHeaders?:unknown};
      if(!req||req.method!==target.method||req.url!==target.path||!Array.isArray(req.rawHeaders)||req.rawHeaders.length>128||req.rawHeaders.length%2)throw invalid();
      const headers:string[]=[];for(let i=0;i<req.rawHeaders.length;i+=2){if(typeof req.rawHeaders[i]!=='string'||typeof req.rawHeaders[i+1]!=='string')throw invalid();if(req.rawHeaders[i].toLowerCase()==='authorization')headers.push(req.rawHeaders[i+1]);}
      if(headers.length!==1||headers[0].length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(headers[0]))throw invalid();
      let verified:LearningVerifiedInvocation;
      try{verified=p.verify(headers[0].slice(7),Object.freeze({issuer:r.issuer,subject:r.subject,audience:r.audience}));}
      catch(error){if(error instanceof HttpException&&error.getStatus()===503)throw unavailable();throw invalid();}
      let v:LearningVerifiedInvocation;try{v=Object.freeze({...synchronous(verified)});}catch{throw invalid();}
      const now=Date.now();if(v.issuer!==r.issuer||!/^[0-9a-f]{32}$/.test(v.jti)||!Number.isSafeInteger(v.issuedAt)||!Number.isSafeInteger(v.expiresAt)||v.issuedAt*1000>now||v.expiresAt*1000<=now||v.expiresAt<=v.issuedAt||v.expiresAt-v.issuedAt>30)throw invalid();
      if(retained.has(v.jti))throw invalid();
      const controller=new AbortController(),signal=AbortSignal.any([outer,controller.signal]);const timer=setTimeout(()=>controller.abort(),preflightMs);inFlight++;
      const run=async()=>{signal.throwIfAborted();const raw=await p.consume(v,freeze({...target,actions:[...target.actions]}),signal);signal.throwIfAborted();gate();
        const a=freeze(learningAssociationSchema.parse(raw)),t=a.ticket;
        if(!isDeepStrictEqual(t.registration,reg)||t.invocationId!==v.jti||t.method!==target.method||t.path!==target.path||t.courseId!==target.courseId||
          [...t.actions].sort().join()!==[...target.actions].sort().join()||t.issuedAt>Date.now()||t.issuedAt<v.issuedAt*1000||t.expiresAt<=Date.now()||t.expiresAt-t.issuedAt>30000||v.expiresAt*1000<=Date.now()||
          t.binding.callerIssuer!==r.issuer||t.binding.serviceAudience!==r.authAudience||t.accessExpiresAt<t.expiresAt||t.sessionExpiresAt<t.expiresAt)throw unavailable();
        for(const action of t.actions)check(a,action);
        const custody=learningCustodySchema.parse(await p.custody(a,signal));signal.throwIfAborted();
        if(!isDeepStrictEqual(custody.binding,t.binding)||custody.authenticatedContextId!==t.authenticatedContextId||custody.authenticatedEpoch!==t.authenticatedEpoch||custody.learnerId!==t.learnerId||custody.sessionId!==t.sessionId||custody.accessExpiresAt!==t.accessExpiresAt||custody.sessionExpiresAt!==t.sessionExpiresAt)throw unavailable();
        for(const action of t.actions)check(a,action);signal.throwIfAborted();if(v.expiresAt*1000<=Date.now())throw unavailable();retained.set(v.jti,a);
        return Object.freeze({invocationId:v.jti,registrationId:r.id,registrationVersion:r.version,callerIssuer:r.issuer,callerSubject:r.subject,serviceAudience:r.audience,callerScope:r.callerScope,delegationId:a.delegationId,delegationVersion:a.delegationVersion,restoreEpoch:r.restoreEpoch,method:t.method,path:t.path,courseId:t.courseId,learnerId:t.learnerId,sessionId:t.sessionId,actions:freeze([...t.actions]),issuedAt:t.issuedAt,expiresAt:t.expiresAt,accessExpiresAt:t.accessExpiresAt,accessToken:custody.accessToken});
      };
      const work=run();void work.then(()=>{inFlight--;},()=>{inFlight--;});
      try{return await new Promise<Awaited<ReturnType<typeof run>>>((resolve,reject)=>{const stop=()=>reject(unavailable());work.then(v=>{signal.removeEventListener('abort',stop);resolve(v);},error=>{signal.removeEventListener('abort',stop);reject(authorityError(error));});if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});}finally{clearTimeout(timer);controller.abort();}
    },
    requireCurrent(e:LearningReadEvidence,action:LearningReadAction){
      gate();const a=retained.get(e.invocationId);if(!a)throw unavailable();const t=a.ticket;
      if(e.registrationId!==r.id||e.registrationVersion!==r.version||e.callerIssuer!==r.issuer||e.callerSubject!==r.subject||e.serviceAudience!==r.audience||e.callerScope!==r.callerScope||e.restoreEpoch!==r.restoreEpoch||e.delegationId!==a.delegationId||e.delegationVersion!==a.delegationVersion||e.learnerId!==t.learnerId||e.sessionId!==t.sessionId||e.courseId!==t.courseId||e.method!==t.method||e.path!==t.path||e.issuedAt!==t.issuedAt||e.expiresAt!==t.expiresAt||e.accessExpiresAt!==t.accessExpiresAt||e.sessionExpiresAt!==t.sessionExpiresAt||!isDeepStrictEqual(e.actions,t.actions))throw unavailable();check(a,action);
    },
  });
}
