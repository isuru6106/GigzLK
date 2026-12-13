import { BadRequestException, ConflictException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { CatalogAuthority } from './catalog';
import { LearnerAuthority } from './progress';

export const BADGE_POLICY = 'quiz-pass-and-self-reported-course-v1';
export function badgeStatus(expiresAt: Date, revokedAt: Date | null, now: Date): 'ACTIVE' | 'EXPIRED' | 'REVOKED' {
  return revokedAt ? 'REVOKED' : expiresAt <= now ? 'EXPIRED' : 'ACTIVE';
}
function uuid(value: string) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new BadRequestException('Invalid identifier');
}
export class LearningBadges {
  constructor(private readonly pool: Pool, private readonly learner = new LearnerAuthority(), private readonly author = new CatalogAuthority()) {}
  private async transaction<T>(run: (tx: PoolClient)=>Promise<T>): Promise<T> {
    const tx = await this.pool.connect().catch(()=>{throw new ServiceUnavailableException('Learning storage unavailable');});
    try { await tx.query('BEGIN'); const result=await run(tx); await tx.query('COMMIT'); return result; }
    catch(error) {
      await tx.query('ROLLBACK').catch(()=>{});
      if(error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Badge outcome unavailable');
    } finally {tx.release();}
  }
  private async prior(tx: PoolClient, scope: string, operationId: string, binding: string) {
    if (typeof scope !== 'string' || !scope.trim() || scope.length>255) throw new ServiceUnavailableException('Authority unavailable');
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify([scope,operationId])]);
    const result=await tx.query('SELECT binding,result FROM learning_badge_operation WHERE caller_scope=$1 AND operation_id=$2',[scope,operationId]);
    if(result.rows[0] && result.rows[0].binding!==binding) throw new ConflictException('Operation binding conflict');
    return result.rows[0];
  }
  private async save(tx:PoolClient,scope:string,operationId:string,binding:string,result:unknown,badgeId:string,action:string) {
    await tx.query('INSERT INTO learning_badge_operation VALUES($1,$2,$3,$4)',[scope,operationId,binding,JSON.stringify(result)]);
    await tx.query('INSERT INTO learning_badge_audit(caller_scope,operation_id,badge_id,action) VALUES($1,$2,$3,$4)',[scope,operationId,badgeId,action]);
  }
  async issue(proof:unknown,operationId:string,attemptId:string) {
    uuid(operationId);uuid(attemptId);
    const identity=await this.learner.resolve(proof);uuid(identity.learnerId);
    const binding=JSON.stringify({action:'ISSUE_BADGE',learnerId:identity.learnerId,attemptId});
    return this.transaction(async tx=>{
      const attempt=await tx.query("SELECT a.*,v.course_id,v.course_revision FROM learning_assessment_attempt a JOIN learning_assessment_version v ON v.id=a.assessment_id AND v.version=a.assessment_version WHERE a.id=$1 AND a.learner_id=$2",[attemptId,identity.learnerId]);
      const evidence=attempt.rows[0];
      if(!evidence) throw new ConflictException('Achievement unavailable');
      await this.learner.require(proof,'ATTEMPT',evidence.course_id,identity.learnerId,tx);
      const previous=await this.prior(tx,identity.callerScope,operationId,binding);
      if(previous) {await this.learner.require(proof,'DISCLOSE_BADGE',evidence.course_id,identity.learnerId,tx);return previous.result;}
      // Distinct operation IDs/qualifying attempts still compete for the same
      // achievement. Serialize before INSERT so its two uniqueness constraints
      // cannot race; permission must be current after this lock wait.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [JSON.stringify(['learning-badge-achievement',identity.learnerId,evidence.assessment_id,evidence.assessment_version])]);
      await this.learner.require(proof,'ISSUE_BADGE',evidence.course_id,identity.learnerId,tx);
      if(evidence.state!=='SUBMITTED' || evidence.result?.passed!==true) throw new ConflictException('Assessment pass required');
      const enrolled=await tx.query('SELECT e.acknowledged_lessons,v.lessons FROM learning_enrolment e JOIN learning_course_version v ON v.course_id=e.course_id AND v.revision=e.published_revision WHERE e.course_id=$1 AND e.learner_id=$2 AND e.published_revision=$3 FOR SHARE OF e',[evidence.course_id,identity.learnerId,evidence.course_revision]);
      const course=enrolled.rows[0];
      if(!course || !course.lessons.length || !course.lessons.every((lesson:{id:string})=>course.acknowledged_lessons.includes(lesson.id))) throw new ConflictException('Course acknowledgements required');
      await this.learner.require(proof,'ISSUE_BADGE',evidence.course_id,identity.learnerId,tx);
      // One immutable achievement per learner and assessment version, even across
      // different qualifying attempts/operation IDs. Revocation never reissues it.
      const inserted=await tx.query("INSERT INTO learning_badge(id,learner_id,assessment_id,assessment_version,attempt_id,course_id,course_revision,policy_version,issued_at,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp(),clock_timestamp()+interval '365 days') ON CONFLICT(learner_id,assessment_id,assessment_version) DO NOTHING RETURNING id,policy_version",[randomUUID(),identity.learnerId,evidence.assessment_id,evidence.assessment_version,attemptId,evidence.course_id,evidence.course_revision,BADGE_POLICY]);
      const badge=inserted.rows[0] || (await tx.query('SELECT id,policy_version FROM learning_badge WHERE learner_id=$1 AND assessment_id=$2 AND assessment_version=$3',[identity.learnerId,evidence.assessment_id,evidence.assessment_version])).rows[0];
      await this.learner.require(proof,'DISCLOSE_BADGE',evidence.course_id,identity.learnerId,tx);
      const result={badgeId:badge.id,policy:badge.policy_version};
      await this.save(tx,identity.callerScope,operationId,binding,result,badge.id,'ISSUE');
      return result;
    });
  }
  async revoke(proof:unknown,operationId:string,badgeId:string,reason:'ISSUED_IN_ERROR'|'CONTENT_WITHDRAWN') {
    uuid(operationId);uuid(badgeId);
    if(!['ISSUED_IN_ERROR','CONTENT_WITHDRAWN'].includes(reason)) throw new BadRequestException('Invalid revocation reason');
    const scope=await this.author.callerScope(proof);
    const binding=JSON.stringify({action:'REVOKE_BADGE',badgeId,reason});
    return this.transaction(async tx=>{
      const found=await tx.query('SELECT course_id FROM learning_badge WHERE id=$1',[badgeId]);
      if(!found.rows[0]) throw new ConflictException('Badge unavailable');
      const courseId=found.rows[0].course_id;
      await this.author.require(proof,'ATTEMPT',courseId,tx);
      const previous=await this.prior(tx,scope,operationId,binding);
      if(previous) {await this.author.require(proof,'DISCLOSE_BADGE',courseId,tx);return previous.result;}
      const locked=await tx.query('SELECT revoked_at,revocation_reason FROM learning_badge WHERE id=$1 FOR UPDATE',[badgeId]);
      await this.author.require(proof,'REVOKE_BADGE',courseId,tx);
      if(locked.rows[0].revoked_at && locked.rows[0].revocation_reason!==reason) throw new ConflictException('Revocation reason conflict');
      if(!locked.rows[0].revoked_at) await tx.query('UPDATE learning_badge SET revoked_at=clock_timestamp(),revocation_reason=$2 WHERE id=$1',[badgeId,reason]);
      await this.author.require(proof,'DISCLOSE_BADGE',courseId,tx);
      const result={badgeId,status:'REVOKED'};
      await this.save(tx,scope,operationId,binding,result,badgeId,'REVOKE');
      return result;
    });
  }
  async verify(proof:unknown,badgeId:string) {
    uuid(badgeId);
    return this.transaction(async tx=>{
      const result=await tx.query('SELECT *,clock_timestamp() AS checked_at FROM learning_badge WHERE id=$1 FOR SHARE',[badgeId]);
      const badge=result.rows[0];
      if(!badge) throw new ConflictException('Badge unavailable');
      await this.author.require(proof,'VERIFY_BADGE',badge.course_id,tx);
      await this.author.require(proof,'DISCLOSE_BADGE',badge.course_id,tx);
      return {badgeId,assessmentId:badge.assessment_id,assessmentVersion:badge.assessment_version,
        issuedAt:badge.issued_at.toISOString(),expiresAt:badge.expires_at.toISOString(),
        status:badgeStatus(badge.expires_at,badge.revoked_at,badge.checked_at),policy:badge.policy_version};
    });
  }
}
