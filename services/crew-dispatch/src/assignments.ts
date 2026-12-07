import { ConflictException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { CrewAuthority, uuid, text } from './staffing';

export type AssignmentWork = Readonly<{
  callerScope:string; operationId:string; requestId:string; invitationId:string;
  requesterId:string; workerId:string; roleId:string; shiftId:string; shiftRevision:string;
}>;
export type AssignmentConfirmation = Readonly<{
  assignmentId:string; contractId:string; assignmentRevision:string; acceptedContractRevision:string;
}>;
export type AssignmentOutcome =
  | {work:AssignmentWork;status:'PENDING'|'UNKNOWN'|'REJECTED'}
  | {work:AssignmentWork;status:'CONFIRMED';confirmation:AssignmentConfirmation};
// Internal candidate port only. No HTTP schema, service grant or live adapter.
export class AssignmentTransport {
  async submit(_work:AssignmentWork):Promise<AssignmentOutcome> {throw new ServiceUnavailableException('Assignment transport unavailable');}
  async lookup(_work:AssignmentWork):Promise<AssignmentOutcome|null> {throw new ServiceUnavailableException('Assignment transport unavailable');}
}
function outcome(value:AssignmentOutcome|null,work:AssignmentWork):{status:string;confirmation:AssignmentConfirmation|null} {
  if(!value||typeof value!=='object'||!value.work||
    Object.keys(work).some(key=>value.work[key as keyof AssignmentWork]!==work[key as keyof AssignmentWork])) {
    return {status:'UNKNOWN',confirmation:null};
  }
  if(value.status==='CONFIRMED') {
    try {
      const receipt=value.confirmation;
      uuid(receipt.assignmentId);uuid(receipt.contractId);
      text(receipt.assignmentRevision,100);text(receipt.acceptedContractRevision,100);
      return {status:'CONFIRMED',confirmation:{
        assignmentId:receipt.assignmentId,contractId:receipt.contractId,
        assignmentRevision:receipt.assignmentRevision,acceptedContractRevision:receipt.acceptedContractRevision,
      }};
    } catch {return {status:'UNKNOWN',confirmation:null};}
  }
  return {status:['PENDING','REJECTED','UNKNOWN'].includes(value.status)?value.status:'UNKNOWN',confirmation:null};
}
export class CrewAssignments {
  constructor(private readonly pool:Pool,private readonly authority:CrewAuthority=new CrewAuthority(),
    private readonly transport:AssignmentTransport=new AssignmentTransport()) {}
  private async transaction<T>(run:(tx:PoolClient)=>Promise<T>):Promise<T> {
    const tx=await this.pool.connect().catch(()=>{throw new ServiceUnavailableException('Crew storage unavailable');});
    try{await tx.query('BEGIN');const result=await run(tx);await tx.query('COMMIT');return result;}
    catch(error){await tx.query('ROLLBACK').catch(()=>{});if(error instanceof HttpException)throw error;throw new ServiceUnavailableException('Assignment outcome unavailable');}
    finally{tx.release();}
  }
  async prepare(proof:unknown,operationId:string,requestId:string,invitationId:string) {
    uuid(operationId);uuid(requestId);uuid(invitationId);
    const identity=await this.authority.resolve(proof);
    const actor=uuid(identity.accountId),scope=text(identity.callerScope,255);
    const binding=JSON.stringify({action:'PREPARE_ASSIGNMENT',actor,requestId,invitationId});
    return this.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([scope,operationId])]);
      await this.authority.require(proof,'ATTEMPT',requestId,tx);
      const previous=await tx.query('SELECT binding,result FROM crew_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId]);
      if(previous.rows[0]) {
        if(previous.rows[0].binding!==binding)throw new ConflictException('Operation binding conflict');
        await this.authority.require(proof,'DISCLOSE_ASSIGNMENT',requestId,tx);return previous.rows[0].result;
      }
      const request=(await tx.query('SELECT * FROM crew_staffing_request WHERE id=$1 FOR UPDATE',[requestId])).rows[0];
      if(!request||request.owner_id!==actor)throw new ForbiddenException('Staffing owner required');
      await this.authority.require(proof,'PREPARE_ASSIGNMENT',requestId,tx);
      const invitation=(await tx.query('SELECT * FROM crew_invitation WHERE id=$1 AND request_id=$2 FOR UPDATE',[invitationId,requestId])).rows[0];
      if(request.state!=='OPEN'||invitation?.state!=='ACCEPTED_PENDING_ASSIGNMENT')throw new ConflictException('Accepted reservation required');
      const existing=await tx.query('SELECT 1 FROM crew_assignment_operation WHERE invitation_id=$1',[invitationId]);
      if(existing.rows.length)throw new ConflictException('Original assignment operation must be reconciled');
      const work:AssignmentWork={callerScope:scope,operationId,requestId,invitationId,requesterId:actor,
        workerId:invitation.worker_id,roleId:invitation.role_id,shiftId:request.shift_id,shiftRevision:request.shift_revision};
      const result={operationId,requestId,invitationId,status:'PREPARED'};
      await this.authority.require(proof,'DISCLOSE_ASSIGNMENT',requestId,tx);
      await tx.query('INSERT INTO crew_operation VALUES($1,$2,$3,$4)',[scope,operationId,binding,JSON.stringify(result)]);
      await tx.query("INSERT INTO crew_assignment_operation(caller_scope,operation_id,invitation_id,request_id,work,status,revision) VALUES($1,$2,$3,$4,$5,'PREPARED',1)",[scope,operationId,invitationId,requestId,JSON.stringify(work)]);
      await tx.query("INSERT INTO crew_assignment_history(caller_scope,operation_id,revision,action,status) VALUES($1,$2,1,'PREPARE','PREPARED')",[scope,operationId]);
      await tx.query('INSERT INTO crew_audit(caller_scope,operation_id,request_id,actor_id,action) VALUES($1,$2,$3,$4,$5)',[scope,operationId,requestId,actor,'PREPARE_ASSIGNMENT']);
      return result;
    });
  }
  async inspect(proof:unknown,operationId:string) {
    uuid(operationId);
    const identity=await this.authority.resolve(proof),scope=text(identity.callerScope,255);
    return this.transaction(async tx=>{
      const operation=(await tx.query('SELECT * FROM crew_assignment_operation WHERE caller_scope=$1 AND operation_id=$2 FOR SHARE',[scope,operationId])).rows[0];
      if(!operation)throw new ConflictException('Assignment operation unresolved');
      await this.authority.require(proof,'LOOKUP_ASSIGNMENT',operation.request_id,tx);
      await this.authority.require(proof,'DISCLOSE_ASSIGNMENT',operation.request_id,tx);
      return {operationId,status:operation.status,confirmation:operation.confirmation,revision:operation.revision};
    });
  }
  async process(proof:unknown,operationId:string) {
    uuid(operationId);
    const identity=await this.authority.resolve(proof),scope=text(identity.callerScope,255);
    const claim=await this.transaction(async tx=>{
      const discovered=(await tx.query('SELECT request_id FROM crew_assignment_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId])).rows[0];
      if(!discovered)throw new ConflictException('Assignment operation unresolved');
      await tx.query('SELECT id FROM crew_staffing_request WHERE id=$1 FOR UPDATE',[discovered.request_id]);
      const operation=(await tx.query('SELECT *,lease_expires_at>clock_timestamp() AS leased FROM crew_assignment_operation WHERE caller_scope=$1 AND operation_id=$2 FOR UPDATE',[scope,operationId])).rows[0];
      await this.authority.require(proof,'DISPATCH_ASSIGNMENT',operation.request_id,tx);
      if(['CONFIRMED','REJECTED'].includes(operation.status))return null;
      if(operation.leased)throw new ConflictException('Assignment operation already claimed');
      if(operation.revision>=2147483646)throw new ConflictException('Assignment coordination revision exhausted');
      const token=randomUUID(),revision=operation.revision+1;
      // Record possible submission before leaving the transaction. A crash or
      // lost acknowledgement after this point permits lookup only, never resend.
      await tx.query("UPDATE crew_assignment_operation SET attempted=true,status='UNKNOWN',lease_token=$3,lease_expires_at=clock_timestamp()+interval '60 seconds',revision=$4 WHERE caller_scope=$1 AND operation_id=$2",[scope,operationId,token,revision]);
      await tx.query("INSERT INTO crew_assignment_history(caller_scope,operation_id,revision,action,status) VALUES($1,$2,$3,$4,'UNKNOWN')",[scope,operationId,revision,operation.attempted?'LOOKUP_STARTED':'SUBMISSION_STARTED']);
      return {work:Object.freeze(operation.work) as AssignmentWork,token,submit:!operation.attempted};
    });
    if(!claim)return this.inspect(proof,operationId);
    let received:AssignmentOutcome|null=null;
    try{received=claim.submit?await this.transport.submit(claim.work):await this.transport.lookup(claim.work);}
    catch { /* Uncertain external outcome stays tied to the original identity. */ }
    const accepted=outcome(received,claim.work);
    await this.transaction(async tx=>{
      await tx.query('SELECT id FROM crew_staffing_request WHERE id=$1 FOR UPDATE',[claim.work.requestId]);
      const operation=(await tx.query('SELECT * FROM crew_assignment_operation WHERE caller_scope=$1 AND operation_id=$2 FOR UPDATE',[scope,operationId])).rows[0];
      await this.authority.require(proof,'RECORD_ASSIGNMENT_OUTCOME',operation.request_id,tx);
      const updated=await tx.query('UPDATE crew_assignment_operation SET status=$3,confirmation=$4,lease_token=NULL,lease_expires_at=NULL,revision=revision+1 WHERE caller_scope=$1 AND operation_id=$2 AND lease_token=$5 AND lease_expires_at>clock_timestamp() RETURNING revision',
        [scope,operationId,accepted.status,accepted.confirmation?JSON.stringify(accepted.confirmation):null,claim.token]);
      if(!updated.rows.length)throw new ConflictException('Assignment claim lost; reconcile original operation');
      await tx.query('UPDATE crew_staffing_request SET revision=revision+1 WHERE id=$1',[operation.request_id]);
      await tx.query("INSERT INTO crew_assignment_history(caller_scope,operation_id,revision,action,status) VALUES($1,$2,$3,'OUTCOME_RECORDED',$4)",[scope,operationId,updated.rows[0].revision,accepted.status]);
    });
    return this.inspect(proof,operationId);
  }
}
