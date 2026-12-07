import { BadRequestException, ForbiddenException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { CrewAuthority, uuid } from './staffing';

export type BatchPage = Readonly<{limit?:number;afterBatchId?:string}>;
type ProgressRow = {
  batch_id:string; id:string; worker_id:string; role_id:string; state:string;
  expires_at:Date; expiry_elapsed:boolean; assignment_state:string|null;
};
const invitationStates=['INVITED','ACCEPTED_PENDING_ASSIGNMENT','DECLINED','EXPIRED','CANCELLED'] as const;
const assignmentStates=['NOT_PREPARED','PREPARED','PENDING','UNKNOWN','CONFIRMED','REJECTED'] as const;

// Owner-only internal reads. This is not a live disclosure grant or an HTTP API.
export class CrewProgress {
  constructor(private readonly pool:Pool,private readonly authority:CrewAuthority=new CrewAuthority()) {}
  private async read<T>(proof:unknown,requestId:string,run:(tx:PoolClient,revision:number)=>Promise<T>):Promise<T> {
    uuid(requestId);
    const identity=await this.authority.resolve(proof),actor=uuid(identity.accountId);
    const tx=await this.pool.connect().catch(()=>{throw new ServiceUnavailableException('Crew storage unavailable');});
    try{
      await tx.query('BEGIN');
      const request=(await tx.query('SELECT owner_id,revision FROM crew_staffing_request WHERE id=$1 FOR SHARE',[requestId])).rows[0];
      if(!request||request.owner_id!==actor)throw new ForbiddenException('Batch progress unavailable');
      await this.authority.require(proof,'READ_BATCH_PROGRESS',requestId,tx);
      // Check before lookup as well as disclosure, so denied callers cannot
      // distinguish an absent batch from an existing one using result codes.
      await this.authority.require(proof,'DISCLOSE_ASSIGNMENT',requestId,tx);
      await this.authority.require(proof,'DISCLOSE_BATCH_PROGRESS',requestId,tx);
      const result=await run(tx,request.revision);
      await this.authority.require(proof,'DISCLOSE_ASSIGNMENT',requestId,tx);
      await this.authority.require(proof,'DISCLOSE_BATCH_PROGRESS',requestId,tx);
      await tx.query('COMMIT');return result;
    } catch(error){
      await tx.query('ROLLBACK').catch(()=>{});
      if(error instanceof HttpException)throw error;
      throw new ServiceUnavailableException('Batch progress unavailable');
    } finally {tx.release();}
  }
  async batches(proof:unknown,requestId:string,page:BatchPage={}) {
    if(!page||typeof page!=='object'||Array.isArray(page)||Object.keys(page).some(key=>!['limit','afterBatchId'].includes(key)))throw new BadRequestException('Invalid batch page');
    const limit=page.limit===undefined?20:page.limit;
    if(!Number.isInteger(limit)||limit<1||limit>50)throw new BadRequestException('Batch limit must be 1-50');
    const after=page.afterBatchId===undefined?null:uuid(page.afterBatchId);
    return this.read(proof,requestId,async(tx,requestRevision)=>{
      const selected=await tx.query('SELECT batch_id FROM crew_invitation WHERE request_id=$1 AND ($2::uuid IS NULL OR batch_id>$2) GROUP BY batch_id ORDER BY batch_id LIMIT $3',[requestId,after,limit+1]);
      const ids=selected.rows.slice(0,limit).map(row=>row.batch_id as string);
      const records=await this.rows(tx,requestId,ids);
      return {requestId,requestRevision,batches:ids.map(batchId=>({batchId,...this.counts(records.filter(row=>row.batch_id===batchId))})),
        nextAfterBatchId:selected.rows.length>limit?ids[ids.length-1]:null};
    });
  }
  async batch(proof:unknown,requestId:string,batchId:string) {
    uuid(batchId);
    return this.read(proof,requestId,async(tx,requestRevision)=>{
      const records=await this.rows(tx,requestId,[batchId]);
      if(!records.length)throw new NotFoundException('Batch unavailable');
      if(records.length>100)throw new ServiceUnavailableException('Batch exceeds supported bounds');
      return {requestId,requestRevision,batchId,...this.counts(records),recipients:records.map(row=>({
        invitationId:row.id,workerId:row.worker_id,roleId:row.role_id,
        invitationState:row.state,expiresAt:row.expires_at.toISOString(),
        expiryElapsed:row.expiry_elapsed,
        assignmentState:row.state==='ACCEPTED_PENDING_ASSIGNMENT'?(row.assignment_state??'NOT_PREPARED'):null,
      }))};
    });
  }
  private async rows(tx:PoolClient,requestId:string,ids:string[]):Promise<ProgressRow[]> {
    // Request writes are bounded to 1000 lifetime invitations. Do not expose
    // operation identities, caller scopes, raw snapshots or confirmation bodies.
    return (await tx.query(`SELECT i.batch_id,i.id,i.worker_id,i.role_id,i.state,i.expires_at,
      (i.state='INVITED' AND i.expires_at<=statement_timestamp()) AS expiry_elapsed,
      o.status AS assignment_state FROM crew_invitation i
      LEFT JOIN crew_assignment_operation o ON o.invitation_id=i.id
      WHERE i.request_id=$1 AND i.batch_id=ANY($2::uuid[]) ORDER BY i.batch_id,i.worker_id,i.id`,[requestId,ids])).rows;
  }
  private counts(rows:ProgressRow[]) {
    const invitations=Object.fromEntries(invitationStates.map(state=>[state,0]));
    const assignments=Object.fromEntries(assignmentStates.map(state=>[state,0]));
    let expiryElapsed=0;
    for(const row of rows){
      invitations[row.state]++;
      if(row.expiry_elapsed)expiryElapsed++;
      if(row.state==='ACCEPTED_PENDING_ASSIGNMENT')assignments[row.assignment_state??'NOT_PREPARED']++;
    }
    return {total:rows.length,invitations,assignments,expiryElapsed};
  }
}
