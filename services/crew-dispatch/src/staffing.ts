import { BadRequestException, ConflictException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';

export type Role = { id: string; name: string; quantity: number };
export type StaffingCommand =
  | { action:'CREATE'; requestId:string; shiftId:string; shiftRevision:string; roles:Role[] }
  | { action:'INVITE'; requestId:string; expectedRevision:number; roleId:string; workerIds:string[]; expiresAt:string }
  | { action:'INVITE_CREW'; requestId:string; expectedRevision:number; roleId:string; crewId:string; crewRevision:number; expiresAt:string }
  | { action:'ACCEPT'|'DECLINE'|'CANCEL_INVITATION'; requestId:string; invitationId:string }
  | { action:'EXPIRE'; requestId:string }
  | { action:'CANCEL_REQUEST'; requestId:string };
export class CrewAuthority {
  // Independently verified identity only. Caller-provided account IDs are not proof.
  async resolve(_proof:unknown):Promise<Readonly<{callerScope:string;accountId:string}>> {
    throw new ServiceUnavailableException('Crew authority unavailable');
  }
  // Local, bounded action/resource checks after waits. No network calls under locks.
  async require(_proof:unknown,_action:string,_resourceId:string,_tx:PoolClient):Promise<void> {
    throw new ForbiddenException('Crew access denied');
  }
}
export function uuid(value:unknown):string {
  if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new BadRequestException('Invalid identifier');
  return value;
}
export function text(value:unknown,max:number):string {
  if(typeof value!=='string'||!value.trim()||value.length>max||value.includes('\0')) throw new BadRequestException('Invalid staffing text');
  return value.trim();
}
export function fields(value:object,expected:string[]) {
  if(!value||typeof value!=='object'||Object.keys(value).sort().join(',')!==expected.sort().join(','))throw new BadRequestException('Unexpected staffing fields');
}
function validate(input:StaffingCommand):StaffingCommand {
  if(!input||typeof input!=='object')throw new BadRequestException('Invalid staffing command');
  const requestId=uuid(input.requestId);
  if(input.action==='CREATE') {
    fields(input,['action','requestId','shiftId','shiftRevision','roles']);
    if(!Array.isArray(input.roles)||input.roles.length<1||input.roles.length>10)throw new BadRequestException('Invalid roles');
    const roles=input.roles.map(role=>{
      fields(role,['id','name','quantity']);
      if(!Number.isInteger(role.quantity)||role.quantity<1||role.quantity>50)throw new BadRequestException('Invalid role capacity');
      return {id:uuid(role.id),name:text(role.name,100),quantity:role.quantity};
    });
    if(new Set(roles.map(role=>role.id)).size!==roles.length)throw new BadRequestException('Duplicate role');
    return {action:'CREATE',requestId,shiftId:uuid(input.shiftId),shiftRevision:text(input.shiftRevision,100),roles};
  }
  if(input.action==='INVITE'||input.action==='INVITE_CREW') {
    fields(input,input.action==='INVITE'?['action','requestId','expectedRevision','roleId','workerIds','expiresAt']:['action','requestId','expectedRevision','roleId','crewId','crewRevision','expiresAt']);
    if(!Number.isInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>=2147483647||
      (input.action==='INVITE'&&(!Array.isArray(input.workerIds)||input.workerIds.length<1||input.workerIds.length>100)))throw new BadRequestException('Invalid invitation batch');
    const workerIds=input.action==='INVITE'?input.workerIds.map(uuid).sort():[];
    if(new Set(workerIds).size!==workerIds.length)throw new BadRequestException('Duplicate recipient');
    if(typeof input.expiresAt!=='string')throw new BadRequestException('Canonical UTC expiry required');
    const expiry=new Date(input.expiresAt);
    if(!Number.isFinite(expiry.getTime())||expiry.toISOString()!==input.expiresAt)throw new BadRequestException('Canonical UTC expiry required');
    if(input.action==='INVITE_CREW') {
      if(!Number.isInteger(input.crewRevision)||input.crewRevision<1||input.crewRevision>=2147483647)throw new BadRequestException('Invalid crew revision');
      return {action:'INVITE_CREW',requestId,roleId:uuid(input.roleId),expectedRevision:input.expectedRevision,crewId:uuid(input.crewId),crewRevision:input.crewRevision,expiresAt:input.expiresAt};
    }
    return {action:'INVITE',requestId,roleId:uuid(input.roleId),expectedRevision:input.expectedRevision,workerIds,expiresAt:input.expiresAt};
  }
  if(['ACCEPT','DECLINE','CANCEL_INVITATION'].includes(input.action)) {
    fields(input,['action','requestId','invitationId']);
    return {action:input.action as 'ACCEPT'|'DECLINE'|'CANCEL_INVITATION',requestId,invitationId:uuid((input as {invitationId:string}).invitationId)};
  }
  if(input.action==='EXPIRE'||input.action==='CANCEL_REQUEST') {
    fields(input,['action','requestId']);return {action:input.action,requestId};
  }
  throw new BadRequestException('Invalid staffing action');
}
export class CrewStaffing {
  constructor(private readonly pool:Pool,private readonly authority:CrewAuthority=new CrewAuthority()) {}
  private async transaction<T>(run:(tx:PoolClient)=>Promise<T>):Promise<T> {
    const tx=await this.pool.connect().catch(()=>{throw new ServiceUnavailableException('Crew storage unavailable');});
    try {await tx.query('BEGIN');const result=await run(tx);await tx.query('COMMIT');return result;}
    catch(error){await tx.query('ROLLBACK').catch(()=>{});if(error instanceof HttpException)throw error;throw new ServiceUnavailableException('Crew outcome unavailable');}
    finally{tx.release();}
  }
  async mutate(proof:unknown,operationId:string,input:StaffingCommand) {
    uuid(operationId);
    const command=validate(input);
    const identity=await this.authority.resolve(proof);
    const actor=uuid(identity.accountId),scope=text(identity.callerScope,255);
    const binding=JSON.stringify({actor,...command});
    return this.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([scope,operationId])]);
      await this.authority.require(proof,'ATTEMPT',command.requestId,tx);
      const previous=await tx.query('SELECT binding,result FROM crew_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId]);
      if(previous.rows[0]) {
        if(previous.rows[0].binding!==binding)throw new ConflictException('Operation binding conflict');
        await this.authority.require(proof,'DISCLOSE',command.requestId,tx);
        return previous.rows[0].result;
      }
      let result:unknown;
      if(command.action==='CREATE') {
        await this.authority.require(proof,'CREATE',command.requestId,tx);
        const inserted=await tx.query("INSERT INTO crew_staffing_request VALUES($1,$2,$3,$4,$5,'OPEN',1) ON CONFLICT DO NOTHING RETURNING id",
          [command.requestId,actor,command.shiftId,command.shiftRevision,JSON.stringify(command.roles)]);
        if(!inserted.rows.length)throw new ConflictException('Staffing request exists');
        result={requestId:command.requestId,revision:1,state:'OPEN'};
      } else {
        const locked=await tx.query('SELECT * FROM crew_staffing_request WHERE id=$1 FOR UPDATE',[command.requestId]);
        const request=locked.rows[0];
        if(!request)throw new ConflictException('Staffing request unavailable');
        await this.authority.require(proof,command.action,command.requestId,tx);
        if(request.state!=='OPEN')throw new ConflictException('Staffing request closed');
        if(request.revision>=2147483647)throw new ConflictException('Staffing revision exhausted');
        const isWorker=command.action==='ACCEPT'||command.action==='DECLINE';
        if(!isWorker&&request.owner_id!==actor)throw new ForbiddenException('Owner action required');
        if(command.action==='INVITE'||command.action==='INVITE_CREW') {
          if(request.revision!==command.expectedRevision)throw new ConflictException('Stale staffing revision');
          if(!request.roles.some((role:Role)=>role.id===command.roleId))throw new BadRequestException('Role unavailable');
          let workerIds:string[],source:object;
          if(command.action==='INVITE_CREW') {
            const crew=(await tx.query('SELECT * FROM crew_group WHERE id=$1 FOR SHARE',[command.crewId])).rows[0];
            await this.authority.require(proof,'USE_CREW',command.crewId,tx);
            if(!crew||crew.leader_id!==actor||crew.state!=='ACTIVE'||crew.revision!==command.crewRevision)throw new ConflictException('Current owned crew required');
            workerIds=(await tx.query("SELECT worker_id FROM crew_member WHERE crew_id=$1 AND state='JOINED' ORDER BY worker_id LIMIT 100",[crew.id])).rows.map(row=>row.worker_id);
            if(!workerIds.length)throw new ConflictException('No consented members');
            source={source:'CONSENTED_CREW',crewId:crew.id,crewRevision:crew.revision};
          } else {workerIds=command.workerIds;source={source:'EXPLICIT_OWNER_SELECTION'};}
          const time=(await tx.query('SELECT clock_timestamp() AS now')).rows[0].now;
          const expiry=new Date(command.expiresAt);
          if(expiry<=time||expiry.getTime()-time.getTime()>7*86400000)throw new BadRequestException('Expiry must be within seven days');
          const total=(await tx.query('SELECT count(*)::int AS n FROM crew_invitation WHERE request_id=$1',[request.id])).rows[0].n;
          if(total+workerIds.length>1000)throw new ConflictException('Invitation history limit');
          const existing=await tx.query('SELECT 1 FROM crew_invitation WHERE request_id=$1 AND role_id=$2 AND worker_id=ANY($3::uuid[])',[request.id,command.roleId,workerIds]);
          if(existing.rows.length)throw new ConflictException('Recipient already invited for role');
          const batchId=randomUUID(),invitations=[];
          for(const workerId of workerIds) {
            const invitationId=randomUUID();
            await tx.query("INSERT INTO crew_invitation VALUES($1,$2,$3,$4,$5,'INVITED',$6,$7)",[invitationId,batchId,request.id,command.roleId,workerId,expiry,JSON.stringify({workerId,...source})]);
            invitations.push({invitationId,workerId});
          }
          result={requestId:request.id,batchId,invitations};
        } else if(command.action==='EXPIRE') {
          const expired=await tx.query("UPDATE crew_invitation SET state='EXPIRED' WHERE request_id=$1 AND state='INVITED' AND expires_at<=clock_timestamp() RETURNING id",[request.id]);
          result={requestId:request.id,expired:expired.rows.length};
        } else if(command.action==='CANCEL_REQUEST') {
          const accepted=await tx.query("SELECT 1 FROM crew_invitation WHERE request_id=$1 AND state='ACCEPTED_PENDING_ASSIGNMENT'",[request.id]);
          if(accepted.rows.length)throw new ConflictException('Accepted reservations require assignment coordination');
          await tx.query("UPDATE crew_invitation SET state='CANCELLED' WHERE request_id=$1 AND state='INVITED'",[request.id]);
          await tx.query("UPDATE crew_staffing_request SET state='CANCELLED' WHERE id=$1",[request.id]);
          result={requestId:request.id,state:'CANCELLED'};
        } else {
          const invitation=(await tx.query('SELECT * FROM crew_invitation WHERE id=$1 AND request_id=$2 FOR UPDATE',[command.invitationId,request.id])).rows[0];
          if(!invitation)throw new ConflictException('Invitation unavailable');
          if(isWorker&&invitation.worker_id!==actor)throw new ForbiddenException('Worker consent required');
          if(invitation.state!=='INVITED')throw new ConflictException('Invitation already resolved');
          let next:string;
          if(command.action==='CANCEL_INVITATION')next='CANCELLED';
          else {
            const expired=(await tx.query('SELECT expires_at<=clock_timestamp() AS expired FROM crew_invitation WHERE id=$1',[invitation.id])).rows[0].expired;
            if(expired)throw new ConflictException('Invitation expired');
            next=command.action==='DECLINE'?'DECLINED':'ACCEPTED_PENDING_ASSIGNMENT';
            if(command.action==='ACCEPT') {
              const role:Role=request.roles.find((role:Role)=>role.id===invitation.role_id);
              const held=(await tx.query("SELECT count(*)::int AS n FROM crew_invitation WHERE request_id=$1 AND role_id=$2 AND state='ACCEPTED_PENDING_ASSIGNMENT'",[request.id,role.id])).rows[0].n;
              const other=await tx.query("SELECT 1 FROM crew_invitation WHERE request_id=$1 AND worker_id=$2 AND state='ACCEPTED_PENDING_ASSIGNMENT'",[request.id,actor]);
              if(held>=role.quantity||other.rows.length)throw new ConflictException('Local capacity unavailable');
            }
          }
          const updated=await tx.query('UPDATE crew_invitation SET state=$2 WHERE id=$1 AND ($3::boolean=false OR expires_at>clock_timestamp()) RETURNING id',[invitation.id,next,isWorker]);
          if(!updated.rows.length)throw new ConflictException('Invitation expired');
          result={requestId:request.id,invitationId:invitation.id,state:next,assignmentConfirmed:false};
        }
        await tx.query('UPDATE crew_staffing_request SET revision=revision+1 WHERE id=$1',[request.id]);
      }
      await this.authority.require(proof,'DISCLOSE',command.requestId,tx);
      await tx.query('INSERT INTO crew_operation VALUES($1,$2,$3,$4)',[scope,operationId,binding,JSON.stringify(result)]);
      await tx.query('INSERT INTO crew_audit(caller_scope,operation_id,request_id,actor_id,action) VALUES($1,$2,$3,$4,$5)',[scope,operationId,command.requestId,actor,command.action]);
      return result;
    });
  }
  async summary(proof:unknown,requestId:string) {
    uuid(requestId);
    const identity=await this.authority.resolve(proof);uuid(identity.accountId);
    return this.transaction(async tx=>{
      await this.authority.require(proof,'READ',requestId,tx);
      const request=(await tx.query('SELECT * FROM crew_staffing_request WHERE id=$1 FOR SHARE',[requestId])).rows[0];
      if(!request||request.owner_id!==identity.accountId)throw new ForbiddenException('Staffing summary unavailable');
      const counts=await tx.query('SELECT role_id,state,count(*)::int AS n FROM crew_invitation WHERE request_id=$1 GROUP BY role_id,state ORDER BY role_id,state',[requestId]);
      const assignments=await tx.query("SELECT i.role_id,count(*)::int AS n FROM crew_invitation i JOIN crew_assignment_operation o ON o.invitation_id=i.id WHERE i.request_id=$1 AND o.status='CONFIRMED' GROUP BY i.role_id",[requestId]);
      await this.authority.require(proof,'DISCLOSE',requestId,tx);
      return {requestId,revision:request.revision,state:request.state,assignmentConfirmed:assignments.rows.length>0,
        roles:request.roles.map((role:Role)=>{
          const reserved=counts.rows.find(row=>row.role_id===role.id&&row.state==='ACCEPTED_PENDING_ASSIGNMENT')?.n||0;
          const assigned=assignments.rows.find(row=>row.role_id===role.id)?.n||0;
          return {...role,reserved:reserved-assigned,unfilled:role.quantity-reserved,assigned};
        }),invitationCounts:counts.rows};
    });
  }
}
