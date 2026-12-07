import { ConflictException, ForbiddenException, BadRequestException, NotFoundException, ServiceUnavailableException, HttpException } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { safeVideoUrl, type Thumbnail } from './media';

export type Lesson = Readonly<{ id: string; title: string; body: string; videoUrl?: string }>;
export type Course = Readonly<{
  id: string; revision: number; state: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  title: string; lessons: Lesson[]; publishedRevision: number | null;
  thumbnail: Thumbnail | null;
}>;
export type Command =
  | { action: 'CREATE'; courseId: string; title: string }
  | { action: 'EDIT'; courseId: string; expectedRevision: number; title: string; lessons: Lesson[] }
  | { action: 'PUBLISH' | 'ARCHIVE'; courseId: string; expectedRevision: number };

// Grants and caller scope must come from a reviewed identity adapter.
export class CatalogAuthority {
  async callerScope(_proof: unknown): Promise<string> { throw new ServiceUnavailableException('Learning authority unavailable'); }
  async require(_proof: unknown, _action: string, _courseId: string, _tx: PoolClient): Promise<void> {
    throw new ForbiddenException('Learning access denied');
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function uuid(value: unknown): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new BadRequestException('Invalid identifier');
  return value;
}
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new BadRequestException('Invalid catalog text');
  }
  return value.trim();
}
function exactKeys(value: object, keys: string[]) {
  if (Object.keys(value).sort().join(',') !== keys.sort().join(',')) throw new BadRequestException('Unexpected command fields');
}
function command(value: Command): Command {
  if (!value || typeof value !== 'object') throw new BadRequestException('Invalid command');
  const courseId = uuid(value.courseId);
  if (value.action === 'CREATE') {
    exactKeys(value, ['action', 'courseId', 'title']);
    return { action: 'CREATE', courseId, title: text(value.title, 200) };
  }
  if (!Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 1 || value.expectedRevision >= 2147483647) {
    throw new BadRequestException('Invalid expected revision');
  }
  const expectedRevision = value.expectedRevision;
  if (value.action === 'EDIT') {
    exactKeys(value, ['action', 'courseId', 'expectedRevision', 'title', 'lessons']);
    if (!Array.isArray(value.lessons) || value.lessons.length > 50) throw new BadRequestException('Invalid lessons');
    const lessons = value.lessons.map(lesson => {
      if (!lesson || typeof lesson !== 'object') throw new BadRequestException('Invalid lesson');
      exactKeys(lesson, lesson.videoUrl === undefined ? ['id', 'title', 'body'] : ['id', 'title', 'body', 'videoUrl']);
      return { id: uuid(lesson.id), title: text(lesson.title, 200), body: text(lesson.body, 20_000),
        ...(lesson.videoUrl === undefined ? {} : {videoUrl: safeVideoUrl(lesson.videoUrl)}) };
    });
    if (new Set(lessons.map(lesson => lesson.id)).size !== lessons.length) throw new BadRequestException('Duplicate lesson');
    return { action: 'EDIT', courseId, expectedRevision, title: text(value.title, 200), lessons };
  }
  if (value.action !== 'PUBLISH' && value.action !== 'ARCHIVE') throw new BadRequestException('Invalid action');
  exactKeys(value, ['action', 'courseId', 'expectedRevision']);
  return { action: value.action, courseId, expectedRevision };
}
const projection = 'id, revision, state, title, lessons, published_revision AS "publishedRevision", thumbnail';

export class LearningCatalog {
  constructor(private readonly pool: Pool, private readonly authority: CatalogAuthority = new CatalogAuthority()) {}

  async mutate(proof: unknown, operationId: string, input: Command): Promise<Course> {
    uuid(operationId);
    const request = command(input);
    const scope = text(await this.authority.callerScope(proof), 255);
    const binding = JSON.stringify(request);
    const tx = await this.pool.connect().catch(() => { throw new ServiceUnavailableException('Learning storage unavailable'); });
    try {
      await tx.query('BEGIN');
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [JSON.stringify([scope, operationId])]);
      await this.authority.require(proof, 'ATTEMPT', request.courseId, tx);
      const previous = await tx.query('SELECT binding,result FROM learning_catalog_operation WHERE caller_scope=$1 AND operation_id=$2', [scope, operationId]);
      if (previous.rows[0]) {
        if (previous.rows[0].binding !== binding) throw new ConflictException('Operation binding conflict');
        await this.authority.require(proof, 'DISCLOSE', request.courseId, tx);
        await tx.query('COMMIT');
        return previous.rows[0].result;
      }
      let result: Course;
      if (request.action === 'CREATE') {
        await this.authority.require(proof, 'CREATE', request.courseId, tx);
        const created = await tx.query<Course>(`INSERT INTO learning_course(id,revision,state,title,lessons)
          VALUES($1,1,'DRAFT',$2,'[]') ON CONFLICT DO NOTHING RETURNING ${projection}`, [request.courseId, request.title]);
        if (!created.rows[0]) throw new ConflictException('Course exists');
        result = created.rows[0];
      } else {
        const locked = await tx.query<Course>(`SELECT ${projection} FROM learning_course WHERE id=$1 FOR UPDATE`, [request.courseId]);
        const current = locked.rows[0];
        if (!current) throw new NotFoundException('Course unavailable');
        await this.authority.require(proof, request.action, request.courseId, tx);
        if (current.revision !== request.expectedRevision) throw new ConflictException('Stale revision');
        if (current.state === 'ARCHIVED' || (request.action !== 'ARCHIVE' && current.state !== 'DRAFT')) throw new ConflictException('Course is immutable');
        if (request.action === 'PUBLISH' && !current.lessons.length) throw new ConflictException('Lessons required');
        result = {
          ...current, revision: current.revision + 1,
          title: request.action === 'EDIT' ? request.title : current.title,
          lessons: request.action === 'EDIT' ? request.lessons : current.lessons,
          state: request.action === 'PUBLISH' ? 'PUBLISHED' : request.action === 'ARCHIVE' ? 'ARCHIVED' : 'DRAFT',
          publishedRevision: request.action === 'PUBLISH' ? current.revision + 1 : current.publishedRevision,
        };
        if (request.action === 'PUBLISH') {
          await tx.query('INSERT INTO learning_course_version(course_id,revision,title,lessons,thumbnail) VALUES($1,$2,$3,$4,$5)',
            [result.id, result.revision, result.title, JSON.stringify(result.lessons), result.thumbnail ? JSON.stringify(result.thumbnail) : null]);
        }
        await tx.query('UPDATE learning_course SET revision=$2,state=$3,title=$4,lessons=$5,published_revision=$6 WHERE id=$1',
          [result.id, result.revision, result.state, result.title, JSON.stringify(result.lessons), result.publishedRevision]);
      }
      await this.authority.require(proof, 'DISCLOSE', request.courseId, tx);
      await tx.query('INSERT INTO learning_catalog_operation VALUES($1,$2,$3,$4)', [scope, operationId, binding, JSON.stringify(result)]);
      await tx.query('INSERT INTO learning_catalog_audit(caller_scope,operation_id,course_id,action,revision) VALUES($1,$2,$3,$4,$5)',
        [scope, operationId, result.id, request.action, result.revision]);
      await tx.query('COMMIT');
      return result;
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Learning operation outcome unavailable');
    } finally { tx.release(); }
  }

  async read(proof: unknown, courseId: string): Promise<Course> {
    uuid(courseId);
    const tx = await this.pool.connect().catch(() => { throw new ServiceUnavailableException('Learning storage unavailable'); });
    try {
      await tx.query('BEGIN');
      await this.authority.require(proof, 'READ', courseId, tx);
      const found = await tx.query<Course>(`SELECT ${projection} FROM learning_course WHERE id=$1`, [courseId]);
      if (!found.rows[0]) throw new NotFoundException('Course unavailable');
      await this.authority.require(proof, 'DISCLOSE', courseId, tx);
      await tx.query('COMMIT');
      return found.rows[0];
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Learning read unavailable');
    } finally { tx.release(); }
  }
}
