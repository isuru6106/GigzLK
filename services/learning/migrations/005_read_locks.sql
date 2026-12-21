-- Explicit administrative provisioning, after 001-004, in the Learning schema.
-- Pre-provision gigzlk_learning_read_runtime as a restricted LOGIN, with no memberships.
-- Requires role administration plus ownership of the Learning schema/tables.
-- No credentials, runtime activation or changes to the shared nine-role packet.
BEGIN;
DO $migration$
DECLARE s text := current_schema();
BEGIN
  IF s IS NULL OR s LIKE 'pg_%' OR s = 'information_schema' THEN
    RAISE EXCEPTION 'Dedicated Learning schema required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='gigzlk_learning_read_runtime'
    AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='gigzlk_learning_read_runtime')) THEN
    RAISE EXCEPTION 'Pre-provision restricted Learning LOGIN without memberships';
  END IF;
  -- Unexpected pre-existing owner identity must be reviewed, never silently reused.
  CREATE ROLE gigzlk_learning_lock_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO gigzlk_learning_lock_owner, gigzlk_learning_read_runtime',s);
  EXECUTE format('GRANT SELECT (id), UPDATE (id) ON %I.learning_course TO gigzlk_learning_lock_owner',s);
  EXECUTE format('GRANT SELECT (course_id,learner_id), UPDATE (course_id) ON %I.learning_enrolment TO gigzlk_learning_lock_owner',s);
  EXECUTE format('GRANT SELECT ON %I.learning_course,%I.learning_course_version,%I.learning_enrolment TO gigzlk_learning_read_runtime',s,s,s);
  -- Bodies are fixed, schema-qualified static SQL. No SQL text, mode or relation input.
  EXECUTE format('CREATE FUNCTION %I.learning_lock_course(p_course uuid) RETURNS void LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path TO pg_catalog AS %L',s,
    format('BEGIN PERFORM id FROM %I.learning_course WHERE id=p_course FOR SHARE; END',s));
  EXECUTE format('CREATE FUNCTION %I.learning_lock_enrolment(p_course uuid,p_learner uuid) RETURNS void LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER SET search_path TO pg_catalog AS %L',s,
    format('BEGIN PERFORM course_id FROM %I.learning_enrolment WHERE course_id=p_course AND learner_id=p_learner FOR SHARE; END',s));
  EXECUTE format('REVOKE ALL ON FUNCTION %I.learning_lock_course(uuid),%I.learning_lock_enrolment(uuid,uuid) FROM PUBLIC',s,s);
  -- PostgreSQL requires new function owners to have schema CREATE at transfer time.
  -- This temporary grant and its revocation occur in the same migration transaction.
  EXECUTE format('GRANT CREATE ON SCHEMA %I TO gigzlk_learning_lock_owner',s);
  EXECUTE format('ALTER FUNCTION %I.learning_lock_course(uuid) OWNER TO gigzlk_learning_lock_owner',s);
  EXECUTE format('ALTER FUNCTION %I.learning_lock_enrolment(uuid,uuid) OWNER TO gigzlk_learning_lock_owner',s);
  EXECUTE format('REVOKE CREATE ON SCHEMA %I FROM gigzlk_learning_lock_owner',s);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %I.learning_lock_course(uuid),%I.learning_lock_enrolment(uuid,uuid) TO gigzlk_learning_read_runtime',s,s);
  -- Named-role default EXECUTE grants survive REVOKE FROM PUBLIC and owner
  -- transfer. Validate the final ACL before anything can become visible.
  IF EXISTS (
    SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid IN (to_regprocedure(format('%I.learning_lock_course(uuid)',s)),
                   to_regprocedure(format('%I.learning_lock_enrolment(uuid,uuid)',s)))
      AND (a.grantee NOT IN ('gigzlk_learning_lock_owner'::regrole,'gigzlk_learning_read_runtime'::regrole)
           OR a.privilege_type<>'EXECUTE' OR a.is_grantable)
  ) OR EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid IN (to_regprocedure(format('%I.learning_lock_course(uuid)',s)),
                   to_regprocedure(format('%I.learning_lock_enrolment(uuid,uuid)',s)))
      AND (p.proowner<>'gigzlk_learning_lock_owner'::regrole
           OR NOT has_function_privilege('gigzlk_learning_read_runtime',p.oid,'EXECUTE'))
  ) THEN
    RAISE EXCEPTION 'Learning lock function ACL drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace=s::regnamespace AND c.relkind IN ('r','p','v','f') AND
    (has_any_column_privilege('gigzlk_learning_read_runtime',c.oid,'INSERT') OR has_any_column_privilege('gigzlk_learning_read_runtime',c.oid,'UPDATE') OR
     has_table_privilege('gigzlk_learning_read_runtime',c.oid,'DELETE') OR has_table_privilege('gigzlk_learning_read_runtime',c.oid,'TRUNCATE') OR
     has_any_column_privilege('gigzlk_learning_read_runtime',c.oid,'REFERENCES') OR has_table_privilege('gigzlk_learning_read_runtime',c.oid,'TRIGGER') OR
     c.relowner=(SELECT oid FROM pg_roles WHERE rolname='gigzlk_learning_read_runtime')))
     OR has_schema_privilege('gigzlk_learning_read_runtime',s,'CREATE') THEN
    RAISE EXCEPTION 'Learning runtime mutation/ownership/DDL privilege drift';
  END IF;
END
$migration$;
COMMIT;
