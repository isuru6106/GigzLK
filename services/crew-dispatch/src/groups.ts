import { BadRequestException, ConflictException, ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { CrewAuthority, uuid, text, fields } from './staffing';

export type CrewCommand =
  | { action:'CREATE_CREW'; crewId:string; name:string }
  | { action:'INVITE_MEMBER'|'REMOVE_MEMBER'; crewId:string; expectedRevision:number; workerId:string }
  | { action:'JOIN_CREW'|'DECLINE_CREW'|'LEAVE_CREW'; crewId:string }
  | { action:'ARCHIVE_CREW'; crewId:string; expectedRevision:number };
function validate(input:CrewCommand):CrewCommand {
  if(!input||typeof input!=='object')throw new BadRequestException('Invalid crew command');
  const crewId=uuid(input.crewId);
  if(input.action==='CREATE_CREW') {
    fields(input,['action','crewId','name']);return {action:'CREATE_CREW',crewId,name:text(input.name,200)};
  }
  if(input.action==='JOIN_CREW'||input.action==='DECLINE_CREW'||input.action==='LEAVE_CREW') {
    fields(input,['action','crewId']);return {action:input.action,crewId};
  }
  if(input.action==='INVITE_MEMBER'||input.action==='REMOVE_MEMBER'||input.action==='ARCHIVE_CREW') {
    if(!Number.isInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>=2147483647)throw new BadRequestException('Invalid crew revision');
    if(input.action==='ARCHIVE_CREW') {
      fields(input,['action','crewId','expectedRevision']);return {action:'ARCHIVE_CREW',crewId,expectedRevision:input.expectedRevision};
    }
    fields(input,['action','crewId','expectedRevision','workerId']);
    return {action:input.action,crewId,expectedRevision:input.expectedRevision,workerId:uuid(input.workerId)};
  }
  throw new BadRequestException('Invalid crew action');
}
export class CrewGroups {
  constructor(private readonly pool:Pool,private readonly authority:CrewAuthority=new CrewAuthority()) {}
  private async transaction<T>(run:(tx:PoolClient)=>Promise<T>):Promise<T> {
    const tx=await this.pool.connect().catch(()=>{throw new ServiceUnavailableException('Crew storage unavailable');});
    try{await tx.query('BEGIN');const result=await run(tx);await tx.query('COMMIT');return result;}
    catch(error){await tx.query('ROLLBACK').catch(()=>{});if(error instanceof HttpException)throw error;throw new ServiceUnavailableException('Crew outcome unavailable');}
    finally{tx.release();}
  }
  async mutate(proof:unknown,operationId:string,input:CrewCommand) {
    uuid(operationId);
    const command=validate(input);
    const identity=await this.authority.resolve(proof);
    const actor=uuid(identity.accountId),scope=text(identity.callerScope,255);
    const binding=JSON.stringify({actor,...command});
    return this.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([scope,operationId])]);
      await this.authority.require(proof,'ATTEMPT_CREW',command.crewId,tx);
      const previous=await tx.query('SELECT binding,result FROM crew_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId]);
      if(previous.rows[0]) {
        if(previous.rows[0].binding!==binding)throw new ConflictException('Operation binding conflict');
        await this.authority.require(proof,'DISCLOSE_CREW',command.crewId,tx);return previous.rows[0].result;
      }
      let result:unknown,revision:number;
      if(command.action==='CREATE_CREW') {
        await this.authority.require(proof,'CREATE_CREW',command.crewId,tx);
        const inserted=await tx.query("INSERT INTO crew_group VALUES($1,$2,$3,'ACTIVE',1) ON CONFLICT DO NOTHING RETURNING id",[command.crewId,actor,command.name]);
        if(!inserted.rows.length)throw new ConflictException('Crew exists');
        revision=1;result={crewId:command.crewId,revision,state:'ACTIVE'};
      } else {
        const crew=(await tx.query('SELECT * FROM crew_group WHERE id=$1 FOR UPDATE',[command.crewId])).rows[0];
        if(!crew)throw new ConflictException('Crew unavailable');
        await this.authority.require(proof,command.action,command.crewId,tx);
        if(crew.revision>=2147483647)throw new ConflictException('Crew revision exhausted');
        if(crew.state!=='ACTIVE')throw new ConflictException('Crew archived');
        const leaderAction=command.action==='INVITE_MEMBER'||command.action==='REMOVE_MEMBER'||command.action==='ARCHIVE_CREW';
        if(leaderAction) {
          if(crew.leader_id!==actor)throw new ForbiddenException('Crew leader action required');
          if(command.expectedRevision!==crew.revision)throw new ConflictException('Stale crew revision');
        }
        revision=crew.revision+1;
        if(command.action==='ARCHIVE_CREW') {
          await tx.query("UPDATE crew_group SET state='ARCHIVED',revision=$2 WHERE id=$1",[crew.id,revision]);
          result={crewId:crew.id,revision,state:'ARCHIVED'};
        } else {
          const workerId=command.action==='INVITE_MEMBER'||command.action==='REMOVE_MEMBER'?command.workerId:actor;
          const membership=(await tx.query('SELECT state FROM crew_member WHERE crew_id=$1 AND worker_id=$2',[crew.id,workerId])).rows[0];
          let state:string;
          if(command.action==='INVITE_MEMBER') {
            if(membership&&['INVITED','JOINED'].includes(membership.state))throw new ConflictException('Membership already active');
            if(!membership) {
              const count=(await tx.query('SELECT count(*)::int AS n FROM crew_member WHERE crew_id=$1',[crew.id])).rows[0].n;
              if(count>=100)throw new ConflictException('Crew member history limit');
            }
            state='INVITED';
            await tx.query("INSERT INTO crew_member VALUES($1,$2,'INVITED') ON CONFLICT(crew_id,worker_id) DO UPDATE SET state='INVITED'",[crew.id,workerId]);
          } else {
            if(!membership)throw new ConflictException('Membership unavailable');
            if(command.action==='JOIN_CREW'||command.action==='DECLINE_CREW') {
              if(membership.state!=='INVITED')throw new ConflictException('Member invitation unavailable');
              state=command.action==='JOIN_CREW'?'JOINED':'DECLINED';
            } else if(command.action==='LEAVE_CREW') {
              if(membership.state!=='JOINED')throw new ConflictException('Joined membership required');
              state='LEFT';
            } else {
              if(!['INVITED','JOINED'].includes(membership.state))throw new ConflictException('Active membership required');
              state='REMOVED';
            }
            await tx.query('UPDATE crew_member SET state=$3 WHERE crew_id=$1 AND worker_id=$2',[crew.id,workerId,state]);
          }
          await tx.query('UPDATE crew_group SET revision=$2 WHERE id=$1',[crew.id,revision]);
          result={crewId:crew.id,workerId,revision,membership:state,acceptsWork:false};
        }
      }
      await this.authority.require(proof,'DISCLOSE_CREW',command.crewId,tx);
      await tx.query('INSERT INTO crew_operation VALUES($1,$2,$3,$4)',[scope,operationId,binding,JSON.stringify(result)]);
      await tx.query('INSERT INTO crew_group_audit(caller_scope,operation_id,crew_id,actor_id,action,revision) VALUES($1,$2,$3,$4,$5,$6)',[scope,operationId,command.crewId,actor,command.action,revision]);
      return result;
    });
  }
  async members(proof:unknown,crewId:string) {
    uuid(crewId);
    const identity=await this.authority.resolve(proof);uuid(identity.accountId);
    return this.transaction(async tx=>{
      await this.authority.require(proof,'READ_CREW',crewId,tx);
      const crew=(await tx.query('SELECT * FROM crew_group WHERE id=$1 FOR SHARE',[crewId])).rows[0];
      if(!crew||crew.leader_id!==identity.accountId)throw new ForbiddenException('Crew list unavailable');
      const members=await tx.query('SELECT worker_id AS "workerId",state FROM crew_member WHERE crew_id=$1 ORDER BY worker_id LIMIT 100',[crewId]);
      await this.authority.require(proof,'DISCLOSE_CREW',crewId,tx);
      return {crewId,revision:crew.revision,state:crew.state,members:members.rows};
    });
  }
}
