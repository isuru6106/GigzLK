import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { acceptedOfferSnapshot } from './contracts';
import { crewRevisionToken } from './crew-revision-token';
import type { CrewOwnerWork } from './crew-owner-source';
import { uuid, rev } from './cross-service-wire';

export type CrewShiftReference = Readonly<{ shiftId:string; jobId:string; jobRevision:number; nativeRevision:number; shiftRevision:string; ownerEpoch:string }>;
export type CrewAssociationCommand = Readonly<{ work:CrewOwnerWork; shift:CrewShiftReference; applicationId:string; applicationRevision:number; offerId:string; offerRevision:number }>;
export type CrewDecisionState = 'PENDING' | 'UNKNOWN' | 'REJECTED';
export type CrewAssociationOutcome = Readonly<{work:CrewOwnerWork;status:CrewDecisionState}> | Readonly<{
  work:CrewOwnerWork;status:'CONFIRMED';confirmation:Readonly<{assignmentId:string;contractId:string;assignmentRevision:string;acceptedContractRevision:string}>
}>;
type Input = (CrewAssociationCommand | Readonly<{ work:CrewOwnerWork }>) & Readonly<{ state?:CrewDecisionState }>;
export type CrewAssociationGrant = Readonly<{ grantId:string; grantVersion:number; issuer:string; subject:string; audience:string; callerScope:string;
  accountId:string; publisherAccountId:string; ownerEpoch:string; expiresAt:number; permissions:readonly ('WRITE'|'READ_HISTORY'|'RECORD'|'REJECT')[] }>;
export type CrewAssociationEvidence = Readonly<{ action:'ASSOCIATE'|'LOOKUP'|'RECORD'; input:Input; grant:CrewAssociationGrant }>;
export type CrewOwnerReceipt = Readonly<{ receiptId:string; work:CrewOwnerWork; state:CrewDecisionState|'CONFIRMED'; ownerEpoch:string; publisherAccountId:string;
  sourceOwner:string; sourceRevision:string; policyRevision:string; fenceId:string; fenceVersion:number; noLateConfirmation:boolean }>;
export type CrewSourceEvidence = Readonly<{ shift:CrewShiftReference; accepted:ReturnType<typeof acceptedOfferSnapshot>; jobState:'OPEN';
  sourceOwner:string; sourceRevision:string; policyRevision:string; fenceId:string; fenceVersion:number }>;
export interface CrewAssociationAuthority {
  admit(proof:unknown,action:CrewAssociationEvidence['action'],input:Input,signal:AbortSignal):Promise<CrewAssociationGrant>;
  // Must independently authenticate the owner evidence issuer, exact original
  // work/state/policy/epoch and durable settlement fence. Parsing grants nothing.
  verifyDecision(proof:unknown,work:CrewOwnerWork,state:CrewDecisionState,signal:AbortSignal):Promise<CrewOwnerReceipt>;
  requireCurrent(phase:'READ'|'WRITE'|'SOURCE'|'EVIDENCE'|'PRE_COMMIT'|'DISCLOSE',evidence:CrewAssociationEvidence,owner?:CrewSourceEvidence|CrewOwnerReceipt):void;
}
export interface CrewAssociationSources {
  // Network/native owner resolution OUTSIDE locks: #421 read + persisted
  // Marketplace Application/accepted Offer + current Job eligibility/fence.
  prepare(command:CrewAssociationCommand,signal:AbortSignal):Promise<{
    shift:CrewShiftReference; offer:unknown; jobState:'OPEN'; sourceOwner:string; sourceRevision:string;
    policyRevision:string; fenceId:string; fenceVersion:number;
  }>;
}
const unavailable=()=>new ServiceUnavailableException({code:'DOMAIN_UNAVAILABLE'});
const conflict=()=>new ConflictException({code:'CONFLICT'}),missing=()=>new NotFoundException({code:'NOT_FOUND'});
const forbidden=()=>new ForbiddenException({code:'FORBIDDEN'});
function exact(value:unknown,keys:string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!==keys.sort().join())throw Error();
  return value as Record<string,unknown>;
}
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[\x21-\x7e]{1,255}$/.test(v);
function freeze<T>(v:T):T{if(v&&typeof v==='object'){for(const x of Object.values(v))freeze(x);Object.freeze(v);}return v;}
function workCopy(value:unknown):CrewOwnerWork{
  const w={...exact(value,['callerScope','operationId','requestId','invitationId','requesterId','workerId','roleId','shiftId','shiftRevision'])};
  if(!ref(w.callerScope)||['operationId','requestId','invitationId','requesterId','workerId','roleId','shiftId'].some(k=>!uuid(w[k])))throw Error();
  crewRevisionToken('SHIFT',w.shiftRevision);return freeze(w) as CrewOwnerWork;
}
function shiftCopy(value:unknown):CrewShiftReference{
  const s={...exact(value,['shiftId','jobId','jobRevision','nativeRevision','shiftRevision','ownerEpoch'])};
  if(![s.shiftId,s.jobId,s.ownerEpoch].every(uuid)||!rev(s.jobRevision)||!rev(s.nativeRevision))throw Error();
  crewRevisionToken('SHIFT',s.shiftRevision);return freeze(s) as CrewShiftReference;
}
function commandCopy(value:unknown):CrewAssociationCommand{
  const c:Record<string,unknown>={...exact(value,['work','shift','applicationId','applicationRevision','offerId','offerRevision'])};
  const raw=value as {work:unknown;shift:unknown};c.work=workCopy(raw.work);c.shift=shiftCopy(raw.shift);
  if(!uuid(c.applicationId)||!uuid(c.offerId)||!rev(c.applicationRevision)||!rev(c.offerRevision))throw Error();
  const out=c as unknown as CrewAssociationCommand;if(out.work.shiftId!==out.shift.shiftId||out.work.shiftRevision!==out.shift.shiftRevision)throw Error();
  return freeze(out);
}
function grantCopy(value:unknown):CrewAssociationGrant{
  const g={...exact(value,['grantId','grantVersion','issuer','subject','audience','callerScope','accountId','publisherAccountId','ownerEpoch','expiresAt','permissions'])};
  if(![g.grantId,g.accountId,g.publisherAccountId,g.ownerEpoch].every(uuid)||!rev(g.grantVersion)||
      ![g.issuer,g.subject,g.audience,g.callerScope].every(ref)||!Number.isSafeInteger(g.expiresAt)||!Array.isArray(g.permissions)||
      !g.permissions.length||new Set(g.permissions).size!==g.permissions.length||g.permissions.some(p=>!['WRITE','READ_HISTORY','RECORD','REJECT'].includes(p)))throw Error();
  g.permissions=[...g.permissions];return freeze(g) as CrewAssociationGrant;
}
function receiptCopy(value:unknown):CrewOwnerReceipt{
  const r={...exact(value,['receiptId','work','state','ownerEpoch','publisherAccountId','sourceOwner','sourceRevision','policyRevision','fenceId','fenceVersion','noLateConfirmation'])};
  if(![r.receiptId,r.ownerEpoch,r.publisherAccountId,r.fenceId].every(uuid)||!rev(r.fenceVersion)||
      ![r.sourceOwner,r.sourceRevision,r.policyRevision].every(ref)||!['PENDING','UNKNOWN','REJECTED','CONFIRMED'].includes(String(r.state))||r.noLateConfirmation!==(r.state==='REJECTED'))throw Error();
  return freeze({...r,work:workCopy(r.work)}) as CrewOwnerReceipt;
}
export function newCrewOwnerToken(kind:'ASSIGNMENT'|'CONTRACT'){
  if(!['ASSIGNMENT','CONTRACT'].includes(kind))throw new BadRequestException({code:'INVALID_REQUEST'});
  return (kind==='ASSIGNMENT'?'gza1.':'gzc1.')+randomBytes(32).toString('base64url');
}
function safe(error:unknown):HttpException{
  if(error instanceof HttpException){const body=error.getResponse(),code=body&&typeof body==='object'&&'code'in body?body.code:undefined;
    if(error.getStatus()===401&&code==='SESSION_INVALID')return new UnauthorizedException({code:'SESSION_INVALID'});
    if(error.getStatus()===403&&code!=='SERVICE_ACCESS_DENIED')return forbidden();
    if(error.getStatus()===404)return missing();if(error.getStatus()===409)return conflict();}
  if(error&&typeof error==='object'&&'code'in error&&error.code==='23505')return conflict();return unavailable();
}
class DeniedAuthority implements CrewAssociationAuthority{
  async admit():Promise<never>{throw unavailable();}async verifyDecision():Promise<never>{throw unavailable();}requireCurrent():never{throw unavailable();}
}
type Row=Record<string,unknown>;
const nsWhere='caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5';
async function insert(c:PoolClient,table:'contract_crew_operation'|'contract_crew_revision_binding'|'contract_crew_owner_association'|'contract_crew_decision',row:Row){
  // Table/column identifiers are fixed source-owned literals, never input keys.
  const keys=Object.keys(row);await c.query('INSERT INTO '+table+'('+keys.join(',')+') VALUES('+keys.map((_,i)=>'$'+(i+1)).join(',')+')',Object.values(row));
}
export class CrewAssociationStore{
  private inFlight=0;
  private readonly admit:CrewAssociationAuthority['admit'];private readonly verify:CrewAssociationAuthority['verifyDecision'];
  private readonly current:CrewAssociationAuthority['requireCurrent'];private readonly prepare:CrewAssociationSources['prepare'];
  constructor(private readonly pool:Pool,authority:CrewAssociationAuthority=new DeniedAuthority(),sources?:CrewAssociationSources,private readonly timeoutMs=3000){
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>3000||['admit','verifyDecision','requireCurrent'].some(k=>typeof Reflect.get(authority,k)!=='function'))throw unavailable();
    this.admit=authority.admit.bind(authority);this.verify=authority.verifyDecision.bind(authority);this.current=authority.requireCurrent.bind(authority);
    this.prepare=sources?.prepare.bind(sources)??(async()=>{throw unavailable();});
  }
  associate(proof:unknown,value:unknown,signal?:AbortSignal){let input:CrewAssociationCommand;try{input=commandCopy(value);}catch{throw new BadRequestException({code:'INVALID_REQUEST'});}return this.run(proof,'ASSOCIATE',input,undefined,signal);}
  lookup(proof:unknown,value:unknown,signal?:AbortSignal){let input:Input;try{input=freeze({work:workCopy(value)});}catch{throw new BadRequestException({code:'INVALID_REQUEST'});}return this.run(proof,'LOOKUP',input,undefined,signal);}
  record(proof:unknown,value:unknown,ownerProof:unknown,signal?:AbortSignal){let input:Input;try{const v=exact(value,['work','state']);if(!['PENDING','UNKNOWN','REJECTED'].includes(String(v.state)))throw Error();input=freeze({work:workCopy(v.work),state:v.state as CrewDecisionState});}catch{throw new BadRequestException({code:'INVALID_REQUEST'});}return this.run(proof,'RECORD',input,ownerProof,signal);}
  private async run(proof:unknown,action:CrewAssociationEvidence['action'],input:Input,ownerProof:unknown,outer?:AbortSignal):Promise<CrewAssociationOutcome>{
    if(this.inFlight>=4||outer?.aborted)throw unavailable();this.inFlight++;
    const controller=new AbortController(),signal=AbortSignal.any([controller.signal,...(outer?[outer]:[])]),end=performance.now()+this.timeoutMs;
    const timer=setTimeout(()=>controller.abort(),this.timeoutMs);
    const work=(async()=>{
      const grant=grantCopy(await this.admit(proof,action,input,signal)),e=freeze({action,input,grant}),w=input.work;
      const check=(phase:Parameters<CrewAssociationAuthority['requireCurrent']>[0],owner?:CrewSourceEvidence|CrewOwnerReceipt)=>{
        signal.throwIfAborted();if(performance.now()>=end||Date.now()>=grant.expiresAt)throw unavailable();
        const v:unknown=this.current(phase,e,owner);if(v!==undefined){if(typeof(v as {then?:unknown})?.then==='function')void Promise.resolve(v).catch(()=>{});throw unavailable();}
      };
      const permission=(p:CrewAssociationGrant['permissions'][number])=>{if(!grant.permissions.includes(p))throw forbidden();};
      if(grant.callerScope!==w.callerScope)throw forbidden();
      if(action==='ASSOCIATE'&&grant.accountId!==w.requesterId)throw forbidden();
      permission(action==='ASSOCIATE'?'WRITE':action==='LOOKUP'?'READ_HISTORY':input.state==='REJECTED'?'REJECT':'RECORD');check('READ');
      const ns=[grant.issuer,grant.subject,grant.audience,grant.callerScope,w.operationId],nsRow={caller_issuer:grant.issuer,caller_subject:grant.subject,caller_audience:grant.audience,caller_scope:grant.callerScope,operation_id:w.operationId};
      let source:CrewSourceEvidence|undefined,receipt:CrewOwnerReceipt|undefined;
      if(action==='ASSOCIATE'){
        const discovered=(await this.pool.query('SELECT command FROM contract_crew_owner_association WHERE '+nsWhere,ns)).rows[0];check('READ');
        if(!discovered){
          const command=input as CrewAssociationCommand,raw=await this.prepare(command,signal);check('READ');
          exact(raw,['shift','offer','jobState','sourceOwner','sourceRevision','policyRevision','fenceId','fenceVersion']);
          const shift=shiftCopy(raw.shift),accepted=acceptedOfferSnapshot(raw.offer,command.offerId);
          if(raw.jobState!=='OPEN'||![raw.sourceOwner,raw.sourceRevision,raw.policyRevision].every(ref)||!uuid(raw.fenceId)||!rev(raw.fenceVersion))throw unavailable();
          if(!isDeepStrictEqual(shift,command.shift)||accepted.jobId!==shift.jobId||accepted.jobRevision!==shift.jobRevision||accepted.applicationId!==command.applicationId||accepted.applicationRevision!==command.applicationRevision||accepted.offerRevision!==command.offerRevision)throw conflict();
          if(accepted.publisherId!==grant.publisherAccountId||accepted.workerId!==w.workerId)throw missing();
          source=freeze({shift,accepted,jobState:'OPEN',sourceOwner:raw.sourceOwner,sourceRevision:raw.sourceRevision,policyRevision:raw.policyRevision,fenceId:raw.fenceId,fenceVersion:raw.fenceVersion});check('SOURCE',source);
        }
      }else if(action==='RECORD'){
        receipt=receiptCopy(await this.verify(ownerProof,w,input.state!,signal));check('EVIDENCE',receipt);
        if(!isDeepStrictEqual(receipt.work,w)||receipt.state!==input.state||receipt.ownerEpoch!==grant.ownerEpoch||receipt.publisherAccountId!==grant.publisherAccountId)throw unavailable();
      }
      let client:PoolClient|undefined,began=false,submitted=false,committed=false,discard=false,result:CrewAssociationOutcome|undefined;
      try{
        client=await this.pool.connect();check('READ');await client.query('BEGIN');began=true;
        await client.query("SELECT set_config('lock_timeout','150ms',true),set_config('statement_timeout',$1,true)",[String(Math.max(1,Math.floor(Math.min(850,end-performance.now()))))]);
        const control=async()=>{const row=(await client!.query('SELECT enabled,owner_epoch,retained_limit,retained_operations,decision_limit FROM contract_crew_control WHERE id=true'+(action==='LOOKUP'?'':' FOR UPDATE'))).rows[0];
          const now=(await client!.query('SELECT clock_timestamp() AS now')).rows[0].now;if(!row?.enabled||row.owner_epoch!==grant.ownerEpoch||!(now instanceof Date)||now.getTime()>=grant.expiresAt)throw unavailable();check('READ');return row;};
        const c=await control();
        let op=(await client.query('SELECT work,publisher_id,owner_epoch FROM contract_crew_operation WHERE '+nsWhere,ns)).rows[0];
        if(op&&op.publisher_id!==grant.publisherAccountId)throw missing();
        if(op&&!isDeepStrictEqual(op.work,w))throw conflict();
        if(op&&op.owner_epoch!==grant.ownerEpoch)throw unavailable();
        const last=async()=>(await client!.query('SELECT revision,state,receipt_id,receipt FROM contract_crew_decision WHERE '+nsWhere+' ORDER BY revision DESC LIMIT 1',ns)).rows[0];
        let previous=await last();
        const association=async()=>(await client!.query('SELECT command,assignment_id,contract_id,assignment_token,accepted_contract_token,contract_owner_epoch FROM contract_crew_owner_association WHERE '+nsWhere,ns)).rows[0];
        const outcome=async():Promise<CrewAssociationOutcome>=>{check('DISCLOSE');permission('READ_HISTORY');const d=await last();if(!d)throw unavailable();
          if(!['PENDING','UNKNOWN','REJECTED','CONFIRMED'].includes(d.state))throw unavailable();
          if(d.state!=='CONFIRMED')return freeze({work:w,status:d.state as CrewDecisionState});
          const a=await association();if(!a||a.contract_owner_epoch!==grant.ownerEpoch||!uuid(a.assignment_id)||!uuid(a.contract_id))throw unavailable();
          return freeze({work:w,status:'CONFIRMED' as const,confirmation:{assignmentId:a.assignment_id,contractId:a.contract_id,assignmentRevision:crewRevisionToken('ASSIGNMENT',a.assignment_token),acceptedContractRevision:crewRevisionToken('CONTRACT',a.accepted_contract_token)}});};
        const reserve=async()=>{if(op)return;if(c.retained_operations>=c.retained_limit)throw unavailable();check('WRITE');
          await insert(client!,'contract_crew_operation',{...nsRow,work:JSON.stringify(w),actor_id:grant.accountId,publisher_id:grant.publisherAccountId,owner_epoch:grant.ownerEpoch,grant_id:grant.grantId,grant_version:grant.grantVersion});op={work:w,publisher_id:grant.publisherAccountId,owner_epoch:grant.ownerEpoch};};
        const decide=async(r:CrewOwnerReceipt)=>{check('EVIDENCE',r);const next=(previous?.revision??0)+1;if(!rev(next)||next>c.decision_limit)throw unavailable();
          await insert(client!,'contract_crew_decision',{...nsRow,revision:next,state:r.state,receipt_id:r.receiptId,receipt:JSON.stringify(r),no_late_confirmation:r.noLateConfirmation,grant_id:grant.grantId,grant_version:grant.grantVersion});previous=await last();};
        if(action==='LOOKUP'){if(!op)throw missing();result=await outcome();}
        else if(action==='RECORD'){
          const duplicate=(await client.query('SELECT receipt FROM contract_crew_decision WHERE '+nsWhere+' AND receipt_id=$6',[...ns,receipt!.receiptId])).rows[0];
          if(duplicate){if(!isDeepStrictEqual(duplicate.receipt,receipt))throw conflict();if(!op)throw missing();result=await outcome();}
          else{if(previous&&['CONFIRMED','REJECTED'].includes(previous.state))throw conflict();if(input.state==='UNKNOWN'&&!previous)throw missing();if(input.state==='PENDING'&&previous)throw conflict();
            await reserve();await decide(receipt!);result=await outcome();}
        }else{
          const command=input as CrewAssociationCommand,a=await association();
          if(a){if(!isDeepStrictEqual(a.command,command))throw conflict();result=await outcome();}
          else{
            if(previous&&['CONFIRMED','REJECTED'].includes(previous.state))throw conflict();if(!source)throw unavailable();check('SOURCE',source);
            const native=(await client.query('SELECT id,assignment_id,publisher_id,worker_id,payload FROM accepted_contract WHERE source_offer_id=$1',[command.offerId])).rows[0];check('SOURCE',source);
            if(!native||native.publisher_id!==grant.publisherAccountId||native.worker_id!==w.workerId)throw missing();
            if(!isDeepStrictEqual(native.payload,source.accepted))throw conflict();await reserve();
            let pair=(await client.query('SELECT assignment_id,offer_id,publisher_id,worker_id,assignment_token,accepted_contract_token,owner_epoch,accepted_snapshot FROM contract_crew_revision_binding WHERE contract_id=$1',[native.id])).rows[0];
            if(pair){if(pair.owner_epoch!==grant.ownerEpoch||pair.assignment_id!==native.assignment_id||pair.offer_id!==command.offerId||pair.publisher_id!==native.publisher_id||pair.worker_id!==native.worker_id||!isDeepStrictEqual(pair.accepted_snapshot,native.payload))throw conflict();}
            else{pair={assignment_token:newCrewOwnerToken('ASSIGNMENT'),accepted_contract_token:newCrewOwnerToken('CONTRACT')};check('WRITE',source);
              await insert(client,'contract_crew_revision_binding',{contract_id:native.id,assignment_id:native.assignment_id,offer_id:command.offerId,publisher_id:native.publisher_id,worker_id:native.worker_id,assignment_revision:1,accepted_contract_revision:1,assignment_token:pair.assignment_token,accepted_contract_token:pair.accepted_contract_token,owner_epoch:grant.ownerEpoch,accepted_snapshot:JSON.stringify(native.payload)});}
            check('WRITE',source);
            await insert(client,'contract_crew_owner_association',{...nsRow,request_id:w.requestId,invitation_id:w.invitationId,requester_id:w.requesterId,role_id:w.roleId,shift_id:w.shiftId,native_shift_revision:command.shift.nativeRevision,shift_revision_token:w.shiftRevision,shift_owner_epoch:command.shift.ownerEpoch,job_id:command.shift.jobId,job_revision:command.shift.jobRevision,application_id:command.applicationId,application_revision:command.applicationRevision,offer_id:command.offerId,offer_revision:command.offerRevision,contract_id:native.id,assignment_id:native.assignment_id,publisher_id:native.publisher_id,worker_id:native.worker_id,assignment_revision:1,accepted_contract_revision:1,assignment_token:pair.assignment_token,accepted_contract_token:pair.accepted_contract_token,contract_owner_epoch:grant.ownerEpoch,command:JSON.stringify(command),writer_grant_id:grant.grantId,writer_grant_version:grant.grantVersion});
            await decide(freeze({receiptId:randomUUID(),work:w,state:'CONFIRMED',ownerEpoch:grant.ownerEpoch,publisherAccountId:grant.publisherAccountId,sourceOwner:source.sourceOwner,sourceRevision:source.sourceRevision,policyRevision:source.policyRevision,fenceId:source.fenceId,fenceVersion:source.fenceVersion,noLateConfirmation:false}));result=await outcome();
          }
        }
        await control();check('PRE_COMMIT',receipt??source);submitted=true;await client.query('COMMIT');committed=true;
      }catch(error){if(client&&began&&!submitted){try{await client.query('ROLLBACK');}catch{discard=true;}}if(submitted&&!committed)discard=true;throw safe(error);}
      finally{client?.release(discard);}
      check('DISCLOSE',receipt??source);if(!result||Buffer.byteLength(JSON.stringify(result))>8192)throw unavailable();return result;
    })();
    void work.then(()=>{this.inFlight--;},()=>{this.inFlight--;});
    try{return await new Promise<Awaited<typeof work>>((resolve,reject)=>{const stop=()=>reject(unavailable());work.then(v=>{signal.removeEventListener('abort',stop);resolve(v);},error=>{signal.removeEventListener('abort',stop);reject(safe(error));});if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});});}
    finally{clearTimeout(timer);controller.abort();}
  }
}
