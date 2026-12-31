import { isDeepStrictEqual } from 'node:util';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { ContractAssertionVerifier, parseContractObject, type TrustedOperationsService } from './operations-assignment-authority';
import { uuid, rev } from './cross-service-wire';
import { crewRevisionToken } from './crew-revision-token';
import type { CrewOwnerWork } from './crew-owner-source';
import type { CrewAssociationOutcome } from './crew-associations';

export const CREW_RECEIVER_IDENTITY = 'urn:gigzlk:local:service:crew-dispatch';
export const CREW_CONTRACT_AUDIENCE = 'urn:gigzlk:local:contract';
export type CrewReceiverAction = 'RESOLVE_CREW_OWNER_ASSOCIATION' | 'LOOKUP_CREW_OWNER_ASSOCIATION';
export type CrewReceiverIdentity = Awaited<ReturnType<ContractAssertionVerifier['admit']>>;
export type CrewReceiverTarget = Readonly<{ action:CrewReceiverAction; operationId:string; work:CrewOwnerWork|null }>;
export type CrewReceiverEvidence = Readonly<{ identity:CrewReceiverIdentity; target:CrewReceiverTarget;
  registrationVersion:number; grantId:string; grantVersion:number; grantIssuer:string; expiresAtMs:number; work:CrewOwnerWork }>;
export interface CrewReceiverAuthority {
  // Independently authenticate current registration, exact original namespace,
  // actor/delegation and historical resource disclosure. No browser selectors.
  resolve(identity:CrewReceiverIdentity,target:CrewReceiverTarget,signal:AbortSignal):Promise<CrewReceiverEvidence>;
  requireCurrent(phase:'ADMIT'|'READ'|'DISCLOSE',evidence:CrewReceiverEvidence):void;
}
export interface CrewReceiverProvisioning {
  // Includes independently protected restore/current control, per-namespace and
  // aggregate reservations. A local boolean/config file is not this authority.
  // Reserve against the configured namespace BEFORE proof replay insertion.
  // target is not yet authenticated and grants no resource/disclosure authority.
  // Reserve durable replay headroom too; settling must not delete consumed jtis.
  reserve(namespace:Readonly<{issuer:string;subject:string;audience:string}>,target:CrewReceiverTarget,signal:AbortSignal):Promise<{
    check(evidence:CrewReceiverEvidence):void;
    settle():Promise<void>;
  }>;
}
export interface CrewReceiverLookup {
  // Only the historical lookup capability, never associate/record/create.
  lookup(proof:CrewReceiverEvidence,work:CrewOwnerWork,signal:AbortSignal):Promise<CrewAssociationOutcome>;
}
export type CrewReceiverRequest = Readonly<{method:string;url:string;rawHeaders:readonly string[];body?:Buffer}>;
export type CrewReceiverReply = Readonly<{status:number;headers:Readonly<{'cache-control':'no-store';'content-type':'application/json'}>;body:unknown}>;
export type CrewReceiverRegistration = Readonly<{identity:TrustedOperationsService;version:number;actions:readonly CrewReceiverAction[]}>;
const unavailable=()=>new ServiceUnavailableException({code:'DOMAIN_UNAVAILABLE'});
const actions:readonly CrewReceiverAction[]=['RESOLVE_CREW_OWNER_ASSOCIATION','LOOKUP_CREW_OWNER_ASSOCIATION'];
const headers=Object.freeze({'cache-control':'no-store','content-type':'application/json'} as const);
const fail=(status:number,code:string):never=>{throw new HttpException({code},status);};
function exact(v:unknown,keys:readonly string[]):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join()!==[...keys].sort().join())throw unavailable();
  return v as Record<string,unknown>;
}
function workCopy(value:unknown):CrewOwnerWork {
  const v={...exact(value,['callerScope','operationId','requestId','invitationId','requesterId','workerId','roleId','shiftId','shiftRevision'])};
  if(typeof v.callerScope!=='string'||! /^[\x21-\x7e]{1,255}$/.test(v.callerScope)||['operationId','requestId','invitationId','requesterId','workerId','roleId','shiftId'].some(k=>!uuid(v[k])))throw unavailable();
  crewRevisionToken('SHIFT',v.shiftRevision);return Object.freeze(v) as CrewOwnerWork;
}
function single(raw:readonly string[],key:string){const values:string[]=[];for(let i=0;i<raw.length;i+=2)if(raw[i].toLowerCase()===key)values.push(raw[i+1]);if(values.length>1)throw unavailable();return values[0];}
function targetCopy(r:CrewReceiverRequest):CrewReceiverTarget {
  if(!Array.isArray(r.rawHeaders)||r.rawHeaders.length>100||r.rawHeaders.length%2||r.rawHeaders.some(h=>typeof h!=='string'||h.length>8192)||r.rawHeaders.reduce((n,h)=>n+Buffer.byteLength(h),0)>16384)throw unavailable();
  const m=/^\/internal\/v1\/contracts\/crew\/operations\/([0-9a-f-]{36})(\/resolve)?$/.exec(r.url);
  if(!m||!uuid(m[1])||r.method!==(m[2]?'POST':'GET'))return fail(400,'INVALID_REQUEST');
  if(single(r.rawHeaders,'content-encoding'))return fail(400,'INVALID_REQUEST');
  if(!m[2]){if(r.body?.length||single(r.rawHeaders,'transfer-encoding')||! [undefined,'0'].includes(single(r.rawHeaders,'content-length')))return fail(400,'INVALID_REQUEST');return Object.freeze({action:'LOOKUP_CREW_OWNER_ASSOCIATION',operationId:m[1],work:null});}
  if(!Buffer.isBuffer(r.body)||r.body.length>4096||single(r.rawHeaders,'content-type')!=='application/json'||single(r.rawHeaders,'idempotency-key')!==m[1])return fail(400,'INVALID_REQUEST');
  let work:CrewOwnerWork;try{work=workCopy(parseContractObject(r.body));}catch{return fail(400,'INVALID_REQUEST');}
  if(work.operationId!==m[1])return fail(400,'INVALID_REQUEST');
  return Object.freeze({action:'RESOLVE_CREW_OWNER_ASSOCIATION',operationId:m[1],work});
}
function evidenceCopy(raw:CrewReceiverEvidence,identity:CrewReceiverIdentity,target:CrewReceiverTarget,version:number){
  exact(raw,['identity','target','registrationVersion','grantId','grantVersion','grantIssuer','expiresAtMs','work']);
  if(!isDeepStrictEqual(raw.identity,identity)||!isDeepStrictEqual(raw.target,target)||raw.registrationVersion!==version||!uuid(raw.grantId)||!rev(raw.grantVersion)||
    ![raw.grantId,raw.grantIssuer].every(s=>typeof s==='string'&&/^[\x21-\x7e]{1,255}$/.test(s))||!Number.isSafeInteger(raw.expiresAtMs)||raw.expiresAtMs>Date.now()+30000)throw unavailable();
  const work=workCopy(raw.work);if(work.operationId!==target.operationId||(target.work&&!isDeepStrictEqual(target.work,work)))throw unavailable();
  return Object.freeze({...raw,identity,target,work});
}
function requireSync(run:()=>void){const v:unknown=run();if(v!==undefined){if(typeof(v as {then?:unknown})?.then==='function')void Promise.resolve(v).catch(()=>{});throw unavailable();}}
function resultCopy(value:CrewAssociationOutcome,work:CrewOwnerWork):CrewAssociationOutcome {
  exact(value,value?.status==='CONFIRMED'?['work','status','confirmation']:['work','status']);
  if(!isDeepStrictEqual(workCopy(value.work),work))throw unavailable();
  if(value.status==='CONFIRMED'){
    const c=exact(value.confirmation,['assignmentId','contractId','assignmentRevision','acceptedContractRevision']);
    if(!uuid(c.assignmentId)||!uuid(c.contractId))throw unavailable();crewRevisionToken('ASSIGNMENT',c.assignmentRevision);crewRevisionToken('CONTRACT',c.acceptedContractRevision);
    return Object.freeze({work,status:'CONFIRMED',confirmation:Object.freeze({...value.confirmation})});
  }
  if(!['PENDING','UNKNOWN','REJECTED'].includes(value.status))throw unavailable();return Object.freeze({work,status:value.status});
}
function errorReply(error:unknown):CrewReceiverReply {
  const status=error instanceof HttpException?error.getStatus():503,body=error instanceof HttpException?error.getResponse():null;
  const code=body&&typeof body==='object'&&'code'in body?body.code:undefined;
  const pair=status===401&&code==='SESSION_INVALID'?[401,'SESSION_INVALID']:status===403&&code==='FORBIDDEN'?[403,'FORBIDDEN']:
    status===404&&code==='NOT_FOUND'?[404,'NOT_FOUND']:status===409&&code==='CONFLICT'?[409,'CONFLICT']:status===400&&code==='INVALID_REQUEST'?[400,'INVALID_REQUEST']:[503,'DOMAIN_UNAVAILABLE'];
  return Object.freeze({status:pair[0] as number,headers,body:Object.freeze({code:pair[1]})});
}

// Not imported by runtime/AppModule and no HTTP listener/controller is mounted.
export class CrewReceiver {
  private readonly verifier?:ContractAssertionVerifier;
  private readonly version:number=0;
  private readonly allowed:readonly CrewReceiverAction[]=[];
  private inFlight=0;
  constructor(pool:Pool,registration?:CrewReceiverRegistration,private readonly authority?:CrewReceiverAuthority,
    private readonly provisioning?:CrewReceiverProvisioning,private readonly lookup?:CrewReceiverLookup,
    private readonly timeoutMs=3000){
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>3000)throw unavailable();
    if(registration){const r=registration;if(r.identity.issuer!==CREW_RECEIVER_IDENTITY||r.identity.subject!==CREW_RECEIVER_IDENTITY||r.identity.audience!==CREW_CONTRACT_AUDIENCE||!rev(r.version)||
      !r.actions.length||new Set(r.actions).size!==r.actions.length||r.actions.some(a=>!actions.includes(a)))throw unavailable();
      this.verifier=new ContractAssertionVerifier(pool,r.identity);this.version=r.version;this.allowed=Object.freeze([...r.actions]);}
  }
  async handle(request:CrewReceiverRequest,outer?:AbortSignal):Promise<CrewReceiverReply>{
    if(!this.verifier||!this.authority||!this.provisioning||!this.lookup||this.inFlight||outer?.aborted)return errorReply(unavailable());
    let target:CrewReceiverTarget;try{target=targetCopy(request);}catch(e){return errorReply(e);}
    const proof=Object.freeze({method:request.method,url:request.url,rawHeaders:Object.freeze([...request.rawHeaders])});
    const abort=new AbortController(),signal=AbortSignal.any([abort.signal,...(outer?[outer]:[])]),end=performance.now()+this.timeoutMs;
    this.inFlight++;const timer=setTimeout(()=>abort.abort(),this.timeoutMs);
    const operation=(async()=>{
      const reservation=await this.provisioning!.reserve(Object.freeze({issuer:CREW_RECEIVER_IDENTITY,subject:CREW_RECEIVER_IDENTITY,audience:CREW_CONTRACT_AUDIENCE}),target,signal);
      let result:CrewAssociationOutcome,settlementStarted=false;
      try{
        signal.throwIfAborted();const identity=await this.verifier!.admit(proof);signal.throwIfAborted();
        // Crew's reviewed profile is stricter than the shared legacy verifier.
        const now=Date.now()/1000;if(identity.expiresAt-identity.issuedAt>30||identity.issuedAt>now||now>=identity.expiresAt)throw unavailable();
        if(!this.allowed.includes(target.action))return fail(403,'FORBIDDEN');
        signal.throwIfAborted();const evidence=evidenceCopy(await this.authority!.resolve(identity,target,signal),identity,target,this.version);
        const check=(phase:'ADMIT'|'READ'|'DISCLOSE')=>{signal.throwIfAborted();if(performance.now()>=end||Date.now()>=evidence.expiresAtMs||Date.now()>=identity.expiresAt*1000)throw unavailable();
          requireSync(()=>reservation.check(evidence));requireSync(()=>this.authority!.requireCurrent(phase,evidence));};
        check('ADMIT');check('READ');result=resultCopy(await this.lookup!.lookup(evidence,evidence.work,signal),evidence.work);check('DISCLOSE');
        if(Buffer.byteLength(JSON.stringify(result))>8192)throw unavailable();
        // Release independent reservation only after owner lookup/cleanup settles.
        settlementStarted=true;await reservation.settle();check('DISCLOSE');return Object.freeze({status:200,headers,body:result});
      }catch(error){if(!settlementStarted)await reservation.settle();throw error;}
    })();
    void operation.then(()=>{this.inFlight--;},()=>{this.inFlight--;});
    try{return await new Promise<CrewReceiverReply>((resolve)=>{const stop=()=>resolve(errorReply(unavailable()));operation.then(v=>{signal.removeEventListener('abort',stop);resolve(v);},e=>{signal.removeEventListener('abort',stop);resolve(errorReply(e));});if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});}
    finally{clearTimeout(timer);abort.abort();}
  }
}
