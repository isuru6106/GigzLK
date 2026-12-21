import {
  ForbiddenException, NotFoundException, ServiceUnavailableException,
  type CallHandler, type ExecutionContext, type NestInterceptor,
} from '@nestjs/common';
import { mergeMap } from 'rxjs';
import type { Pool, PoolClient } from 'pg';
import { ObjectStorage } from './media';
import { createReviewedLearningComposition } from './reviewed-composition';
import { localCheck } from './runtime-boundary';
import { postgresReadLocks, reviewedReadLocks } from './read-locks';

export type LearningReadAction = 'READ' | 'READ_PROGRESS' | 'DISCLOSE';
export type LearningReadScope = Readonly<{ courseId: string; learnerId: string; callerScope: string }>;
// Trusted host ports, NOT a new assertion wire format or an accepting verifier.
export interface LearningReadPorts {
  authenticate(request: unknown): Promise<Readonly<object>>;
  resolve(proof: Readonly<object>): Promise<Readonly<{ learnerId: string; callerScope: string }>>;
  // Must check current captured registration/session/grant/restore identity locally.
  // Returning a promise or any value denies; remote IO cannot run under DB locks.
  requireRead(proof: Readonly<object>, action: LearningReadAction, scope: LearningReadScope): void;
  assertCurrent(): void;
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const unavailable = () => new ServiceUnavailableException('Learning read authority unavailable');
type Invocation = Readonly<LearningReadScope & { source: Readonly<object>; progress: boolean }>;

// Startup audit only; never provisions roles or changes grants.
export async function requireLearningReadRole(pool: Pool) {
  try {
    const allowedLocks = await reviewedReadLocks(pool);
    const identity = (await pool.query<{ safe: boolean }>(`SELECT
      (current_user=session_user AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
       AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND has_schema_privilege(current_user,n.oid,'CREATE'))
       AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE pg_has_role(current_user,m.roleid,'MEMBER'))
       AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND pg_has_role(current_user,c.relowner,'USAGE'))
       AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND
         (pg_has_role(current_user,p.proowner,'USAGE') OR (p.prosecdef AND has_function_privilege(current_user,p.oid,'EXECUTE') AND NOT (p.oid=ANY($1::oid[])))))) AS safe
      FROM pg_roles WHERE rolname=current_user`, [allowedLocks])).rows[0];
    if (identity?.safe !== true) throw unavailable();
    const excess = (await pool.query<{ present: boolean }>(`SELECT EXISTS(
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE left(n.nspname,3)<>'pg_' AND n.nspname<>'information_schema' AND (
        CASE WHEN c.relkind IN ('r','p','v','m','f') THEN
          has_any_column_privilege(current_user,c.oid,'INSERT') OR has_any_column_privilege(current_user,c.oid,'UPDATE')
          OR has_any_column_privilege(current_user,c.oid,'REFERENCES') OR has_table_privilege(current_user,c.oid,'DELETE')
          OR has_table_privilege(current_user,c.oid,'TRUNCATE') OR has_table_privilege(current_user,c.oid,'TRIGGER')
          OR ((n.nspname<>current_schema() OR c.relname NOT IN ('learning_course','learning_course_version','learning_enrolment')) AND has_any_column_privilege(current_user,c.oid,'SELECT'))
        WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE') OR has_sequence_privilege(current_user,c.oid,'UPDATE')
        ELSE false END)) AS present`)).rows[0];
    if (excess?.present !== false) throw unavailable();
    const delegation = (await pool.query<{ present: boolean }>(`SELECT (
      EXISTS(SELECT 1 FROM information_schema.role_table_grants WHERE left(table_schema,3)<>'pg_' AND table_schema<>'information_schema' AND grantee IN (current_user,'PUBLIC') AND is_grantable='YES')
      OR EXISTS(SELECT 1 FROM information_schema.role_column_grants WHERE left(table_schema,3)<>'pg_' AND table_schema<>'information_schema' AND grantee IN (current_user,'PUBLIC') AND is_grantable='YES')
      OR EXISTS(SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE a.grantee=0 OR a.grantee=(SELECT oid FROM pg_roles WHERE rolname=current_user))) AS present`)).rows[0];
    if (delegation?.present !== false) throw unavailable();
    for (const table of ['learning_course', 'learning_course_version', 'learning_enrolment']) {
      const access = (await pool.query<{ safe: boolean }>(`SELECT
        (has_table_privilege(current_user,$1,'SELECT') AND NOT has_any_column_privilege(current_user,$1,'INSERT')
         AND NOT has_any_column_privilege(current_user,$1,'UPDATE') AND NOT has_any_column_privilege(current_user,$1,'REFERENCES')
         AND NOT has_table_privilege(current_user,$1,'DELETE') AND NOT has_table_privilege(current_user,$1,'TRUNCATE')
         AND NOT has_table_privilege(current_user,$1,'TRIGGER')) AS safe`, [table])).rows[0];
      if (access?.safe !== true) throw unavailable();
    }
  } catch { throw unavailable(); }
}

export function createLearningReadHost(env: NodeJS.ProcessEnv, pool: Pool, ports: LearningReadPorts) {
  if (!ports || [ports.authenticate, ports.resolve, ports.requireRead, ports.assertCurrent].some(f => typeof f !== 'function'))
    throw unavailable();
  const authenticate = ports.authenticate.bind(ports), resolve = ports.resolve.bind(ports);
  const requireRead = ports.requireRead.bind(ports), current = ports.assertCurrent.bind(ports);
  const sources = new WeakMap<object, Invocation>(), requests = new WeakMap<object, Invocation>();
  const check = (invocation: Invocation, action: LearningReadAction) => {
    localCheck(current);
    localCheck(() => requireRead(invocation.source, action, invocation));
    localCheck(current);
  };
  const invocation = (source: unknown) => {
    localCheck(current);
    if (!source || typeof source !== 'object') throw unavailable();
    const value = sources.get(source);
    if (!value) throw unavailable();
    return value;
  };
  async function published(tx: Pick<PoolClient, 'query'>, scope: Invocation) {
    const found = await tx.query<{ state: string; published_revision: number; revision: number }>(
      'SELECT state,published_revision,revision FROM learning_course WHERE id=$1', [scope.courseId],
    );
    if (!found.rows[0]) throw new NotFoundException('Course unavailable');
    const course = found.rows[0];
    if (course.state !== 'PUBLISHED' || !Number.isSafeInteger(course.published_revision) || course.published_revision < 1)
      throw new ForbiddenException('Course unavailable');
    return course;
  }
  const composition = createReviewedLearningComposition(env, {
    assertCurrent: current,
    storage: new ObjectStorage(),
    http: { async authenticate(request: unknown) {
      localCheck(current);
      if (!request || typeof request !== 'object') throw unavailable();
      const req = request as { method?: unknown; url?: unknown };
      const match = typeof req.url === 'string'
        ? /^\/api\/v1\/learning\/courses\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(\/progress)?$/.exec(req.url) : null;
      if (req.method !== 'GET' || !match) throw new ForbiddenException('Learning read path denied');
      const source = await authenticate(request);
      localCheck(current);
      if (!source || typeof source !== 'object' || !Object.isFrozen(source)) throw unavailable();
      const identity = Object.freeze({ ...await resolve(source) });
      localCheck(current);
      if (!uuid.test(identity.learnerId) || typeof identity.callerScope !== 'string' ||
          !identity.callerScope || identity.callerScope.length > 255 || sources.has(source)) throw unavailable();
      const value = Object.freeze({ ...identity, source, courseId: match[1], progress: !!match[2] });
      check(value, value.progress ? 'READ_PROGRESS' : 'READ');
      sources.set(source, value); requests.set(request, value);
      return source;
    } },
    catalog: {
      async callerScope() { throw new ForbiddenException('Learning mutations denied'); },
      async require(source, action, courseId, tx) {
        const value = invocation(source);
        if (value.progress || value.courseId !== courseId || !['READ', 'DISCLOSE'].includes(action))
          throw new ForbiddenException('Learning action denied');
        check(value, action as LearningReadAction);
        await published(tx, value);
        check(value, action as LearningReadAction);
      },
    },
    learner: {
      async resolve(source) {
        const value = invocation(source);
        if (!value.progress) throw new ForbiddenException('Learning action denied');
        check(value, 'READ_PROGRESS');
        return Object.freeze({ callerScope: value.callerScope, learnerId: value.learnerId });
      },
      async require(source, action, courseId, learnerId, tx) {
        const value = invocation(source);
        if (!value.progress || courseId !== value.courseId || learnerId !== value.learnerId ||
            !['READ_PROGRESS', 'DISCLOSE'].includes(action)) throw new ForbiddenException('Learning action denied');
        check(value, action as LearningReadAction);
        await published(tx, value);
        check(value, action as LearningReadAction);
      },
    },
  });
  const interceptor: NestInterceptor = {
    intercept(context: ExecutionContext, next: CallHandler) {
      const request = context.switchToHttp().getRequest<object>();
      return next.handle().pipe(mergeMap(async (result: unknown) => {
        const value = requests.get(request);
        if (!value || !result || typeof result !== 'object') throw unavailable();
        check(value, 'DISCLOSE');
        const course = await published(pool, value);
        check(value, 'DISCLOSE'); // last synchronous authority check before projection/disclosure
        const row = result as Record<string, unknown>;
        if (!Number.isSafeInteger(row.revision) || (row.revision as number) < 1) throw unavailable();
        const ids = (input: unknown) => {
          if (!Array.isArray(input) || input.length > 50 || input.some(id => typeof id !== 'string' || !uuid.test(id))) throw unavailable();
          return input;
        };
        if (value.progress) {
          if (row.courseId !== value.courseId || row.learnerId !== value.learnerId ||
              row.publishedRevision !== course.published_revision ||
              !['IN_PROGRESS', 'SELF_REPORTED_COMPLETE'].includes(String(row.status)) ||
              row.evidence !== 'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT') throw unavailable();
          return { courseId: row.courseId, revision: row.revision, publishedRevision: row.publishedRevision,
            status: row.status, evidence: row.evidence, acknowledgedLessons: ids(row.acknowledgedLessons), lessonCount: row.lessonCount };
        }
        if (row.id !== value.courseId || row.state !== 'PUBLISHED' || row.publishedRevision !== course.published_revision ||
            row.revision !== course.revision || typeof row.title !== 'string' || !Array.isArray(row.lessons)) throw unavailable();
        const lessons = ids(row.lessons.map(lesson => lesson?.id)).map(id => ({ id }));
        return { id: row.id, revision: row.revision, state: row.state, title: row.title,
          publishedRevision: row.publishedRevision, lessons };
      }));
    },
  };
  return Object.freeze({ ...composition, readInterceptor: Object.freeze(interceptor), readLocks: postgresReadLocks });
}
