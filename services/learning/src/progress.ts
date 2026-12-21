import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';

export class LearnerAuthority {
  async resolve(_proof: unknown): Promise<Readonly<{ callerScope: string; learnerId: string }>> {
    throw new ServiceUnavailableException('Learning authority unavailable');
  }
  async require(_proof: unknown, _action: string, _courseId: string, _learnerId: string, _tx: PoolClient): Promise<void> {
    throw new ForbiddenException('Learning access denied');
  }
}
type ProgressCommand =
  | { action: 'ENROL'; courseId: string; publishedRevision: number }
  | { action: 'ACKNOWLEDGE'; courseId: string; expectedRevision: number; lessonId: string };
export type LearningProgress = Readonly<{
  courseId: string; learnerId: string; publishedRevision: number; revision: number;
  acknowledgedLessons: string[]; lessonCount: number;
  status: 'IN_PROGRESS' | 'SELF_REPORTED_COMPLETE';
  evidence: 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT';
}>;
function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) {
    throw new BadRequestException('Invalid identifier');
  }
  return value;
}
function positiveRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value >= 2147483647) {
    throw new BadRequestException('Invalid revision');
  }
  return value;
}
function validate(value: ProgressCommand): ProgressCommand {
  if (!value || typeof value !== 'object') throw new BadRequestException('Invalid progress command');
  const courseId = uuid(value.courseId);
  const keys = Object.keys(value).sort().join(',');
  if (value.action === 'ENROL' && keys === 'action,courseId,publishedRevision') {
    return { action: 'ENROL', courseId, publishedRevision: positiveRevision(value.publishedRevision) };
  }
  if (value.action === 'ACKNOWLEDGE' && keys === 'action,courseId,expectedRevision,lessonId') {
    return { action: 'ACKNOWLEDGE', courseId, expectedRevision: positiveRevision(value.expectedRevision), lessonId: uuid(value.lessonId) };
  }
  throw new BadRequestException('Invalid progress fields');
}
function projection(courseId: string, learnerId: string,
  enrolment: { published_revision: number; revision: number; acknowledged_lessons: string[] }, lessonIds: string[]): LearningProgress {
  return {
    courseId, learnerId, publishedRevision: enrolment.published_revision,
    revision: enrolment.revision, acknowledgedLessons: [...enrolment.acknowledged_lessons].sort(),
    lessonCount: lessonIds.length,
    status: lessonIds.length > 0 && lessonIds.every(id => enrolment.acknowledged_lessons.includes(id)) ? 'SELF_REPORTED_COMPLETE' : 'IN_PROGRESS',
    evidence: 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT',
  };
}
export interface ProgressReadLocks {
  course(tx: PoolClient, courseId: string): Promise<void>;
  enrolment(tx: PoolClient, courseId: string, learnerId: string): Promise<void>;
}
export class LearnerProgress {
  constructor(private readonly pool: Pool, private readonly authority: LearnerAuthority = new LearnerAuthority(), private readonly readLocks?: ProgressReadLocks) {}

  // Current self progress is distinct from immutable historical mutation results.
  async read(proof: unknown, courseId: string): Promise<LearningProgress> {
    uuid(courseId);
    const learnerId = uuid((await this.authority.resolve(proof)).learnerId);
    const tx = await this.pool.connect().catch(() => { throw new ServiceUnavailableException('Learning storage unavailable'); });
    try {
      await tx.query('BEGIN');
      if (this.readLocks) await this.readLocks.course(tx, courseId);
      const course = await tx.query('SELECT id FROM learning_course WHERE id=$1' + (this.readLocks ? '' : ' FOR SHARE'), [courseId]);
      await this.authority.require(proof, 'READ_PROGRESS', courseId, learnerId, tx);
      await this.authority.require(proof, 'DISCLOSE', courseId, learnerId, tx);
      if (!course.rows.length) throw new NotFoundException('Progress unavailable');
      if (this.readLocks) await this.readLocks.enrolment(tx, courseId, learnerId);
      const found = await tx.query('SELECT published_revision,revision,acknowledged_lessons FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2' + (this.readLocks ? '' : ' FOR SHARE'), [courseId, learnerId]);
      // Recheck after the enrolment wait. No caller-supplied learner identity.
      await this.authority.require(proof, 'READ_PROGRESS', courseId, learnerId, tx);
      await this.authority.require(proof, 'DISCLOSE', courseId, learnerId, tx);
      const enrolment = found.rows[0];
      if (!enrolment) throw new NotFoundException('Progress unavailable');
      const snapshot = await tx.query('SELECT lessons FROM learning_course_version WHERE course_id=$1 AND revision=$2', [courseId, enrolment.published_revision]);
      const result = projection(courseId, learnerId, enrolment, snapshot.rows[0].lessons.map((lesson: {id:string}) => lesson.id));
      await this.authority.require(proof, 'DISCLOSE', courseId, learnerId, tx);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Learning progress unavailable');
    } finally { tx.release(); }
  }

  async mutate(proof: unknown, operationId: string, input: ProgressCommand): Promise<LearningProgress> {
    uuid(operationId);
    const request = validate(input);
    const resolved = await this.authority.resolve(proof);
    const learnerId = uuid(resolved.learnerId);
    const scope = resolved.callerScope;
    if (typeof scope !== 'string' || !scope.trim() || scope !== scope.trim() || scope.length > 255) {
      throw new ServiceUnavailableException('Learning authority unavailable');
    }
    const binding = JSON.stringify({ learnerId, ...request });
    const tx = await this.pool.connect().catch(() => { throw new ServiceUnavailableException('Learning storage unavailable'); });
    try {
      await tx.query('BEGIN');
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([scope, operationId])]);
      await this.authority.require(proof, 'ATTEMPT', request.courseId, learnerId, tx);
      const prior = await tx.query('SELECT binding,result FROM learning_progress_operation WHERE caller_scope=$1 AND operation_id=$2', [scope, operationId]);
      if (prior.rows[0]) {
        if (prior.rows[0].binding !== binding) throw new ConflictException('Operation binding conflict');
        await this.authority.require(proof, 'DISCLOSE', request.courseId, learnerId, tx);
        await tx.query('COMMIT');
        return prior.rows[0].result;
      }
      // Course lock serializes enrolment with archival without external calls.
      const course = await tx.query('SELECT state,published_revision FROM learning_course WHERE id=$1 FOR SHARE', [request.courseId]);
      if (!course.rows[0]) throw new NotFoundException('Course unavailable');
      await this.authority.require(proof, request.action, request.courseId, learnerId, tx);
      if (request.action === 'ENROL') {
        if (course.rows[0].state !== 'PUBLISHED' || course.rows[0].published_revision !== request.publishedRevision) {
          throw new ConflictException('Published course unavailable');
        }
        await tx.query('INSERT INTO learning_enrolment(course_id,learner_id,published_revision) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [request.courseId, learnerId, request.publishedRevision]);
      }
      const found = await tx.query('SELECT published_revision,revision,acknowledged_lessons FROM learning_enrolment WHERE course_id=$1 AND learner_id=$2 FOR UPDATE',
        [request.courseId, learnerId]);
      const enrolment = found.rows[0];
      if (!enrolment) throw new NotFoundException('Enrolment unavailable');
      if (request.action === 'ENROL' && enrolment.published_revision !== request.publishedRevision) throw new ConflictException('Enrolment version conflict');
      const snapshot = await tx.query('SELECT lessons FROM learning_course_version WHERE course_id=$1 AND revision=$2',
        [request.courseId, enrolment.published_revision]);
      const lessonIds: string[] = snapshot.rows[0].lessons.map((lesson: { id: string }) => lesson.id);
      if (request.action === 'ACKNOWLEDGE') {
        if (course.rows[0].state === 'ARCHIVED') throw new ConflictException('Course archived');
        if (enrolment.revision !== request.expectedRevision) throw new ConflictException('Stale progress revision');
        if (!lessonIds.includes(request.lessonId)) throw new BadRequestException('Lesson does not belong to enrolled version');
        if (!enrolment.acknowledged_lessons.includes(request.lessonId)) {
          enrolment.acknowledged_lessons.push(request.lessonId);
          enrolment.acknowledged_lessons.sort();
          enrolment.revision++;
          await tx.query('UPDATE learning_enrolment SET acknowledged_lessons=$3,revision=$4 WHERE course_id=$1 AND learner_id=$2',
            [request.courseId, learnerId, enrolment.acknowledged_lessons, enrolment.revision]);
        }
      }
      const result = projection(request.courseId, learnerId, enrolment, lessonIds);
      await this.authority.require(proof, 'DISCLOSE', request.courseId, learnerId, tx);
      await tx.query('INSERT INTO learning_progress_operation VALUES($1,$2,$3,$4)', [scope, operationId, binding, JSON.stringify(result)]);
      await tx.query('INSERT INTO learning_progress_audit(caller_scope,operation_id,course_id,learner_id,action) VALUES($1,$2,$3,$4,$5)',
        [scope, operationId, request.courseId, learnerId, request.action]);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Learning operation outcome unavailable');
    } finally { tx.release(); }
  }
}
