import type { Pool, PoolClient } from 'pg';
import { ServiceUnavailableException } from '@nestjs/common';
import type { ProgressReadLocks } from './progress';

// Exact, reviewed exceptions only. Missing/mutated functions or extra SECURITY
// DEFINER execution must never turn the read-role audit into a broad exemption.
export async function reviewedReadLocks(pool: Pool): Promise<string[]> {
  const found = await pool.query<{ oid: string; valid: boolean }>(
    `SELECT p.oid::text, (
      p.prosecdef AND p.proisstrict AND p.provolatile='v' AND p.prorettype='void'::regtype
      AND l.lanname='plpgsql' AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND r.rolname='gigzlk_learning_lock_owner' AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR r.rolinherit)
      AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
      AND NOT has_schema_privilege(r.oid,n.oid,'CREATE')
      AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='gigzlk_learning_read_runtime')) OR a.is_grantable)
      AND has_function_privilege(current_user,p.oid,'EXECUTE')
      AND ((p.proname='learning_lock_course' AND p.proargtypes='2950'::oidvector AND p.prosrc=format('BEGIN PERFORM id FROM %I.learning_course WHERE id=p_course FOR SHARE; END',n.nspname))
        OR (p.proname='learning_lock_enrolment' AND p.proargtypes='2950 2950'::oidvector AND p.prosrc=format('BEGIN PERFORM course_id FROM %I.learning_enrolment WHERE course_id=p_course AND learner_id=p_learner FOR SHARE; END',n.nspname)))
    ) AS valid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_roles r ON r.oid=p.proowner JOIN pg_language l ON l.oid=p.prolang
    WHERE n.nspname=current_schema() AND p.proname IN ('learning_lock_course','learning_lock_enrolment')`);
  if (found.rows.length !== 2 || found.rows.some(row => row.valid !== true))
    throw new ServiceUnavailableException('Learning lock provisioning unavailable');
  return found.rows.map(row => row.oid);
}

// Resolve the configured schema on this same transaction connection and quote
// it as an identifier; neither request fields nor search_path can supply SQL.
async function lock(tx: PoolClient, name: string, values: string[]) {
  const schema = (await tx.query<{ name: string }>('SELECT current_schema() AS name')).rows[0]?.name;
  if (!schema) throw new ServiceUnavailableException('Learning lock schema unavailable');
  const qualified = '"' + schema.replaceAll('"', '""') + '".' + name;
  await tx.query('SELECT ' + qualified + '(' + values.map((_, i) => '$' + (i + 1) + '::uuid').join(',') + ')', values);
}
export const postgresReadLocks: Readonly<ProgressReadLocks> = Object.freeze({
  course: (tx: PoolClient, course: string) => lock(tx, 'learning_lock_course', [course]),
  enrolment: (tx: PoolClient, course: string, learner: string) => lock(tx, 'learning_lock_enrolment', [course, learner]),
});
