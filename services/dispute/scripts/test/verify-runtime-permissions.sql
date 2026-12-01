\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
    IF current_database() <> 'gigzlk_dispute_test'
       OR current_user <> 'dispute_runtime' THEN
        RAISE EXCEPTION 'Requires dispute_runtime on gigzlk_dispute_test';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_roles
        WHERE rolname = current_user
          AND (
              rolsuper
              OR rolcreatedb
              OR rolcreaterole
              OR rolreplication
              OR rolbypassrls
          )
    ) THEN
        RAISE EXCEPTION 'Runtime role has privileged attributes';
    END IF;

    IF pg_has_role(current_user, 'dispute_migrator', 'MEMBER') THEN
        RAISE EXCEPTION 'Runtime role must not belong to migration role';
    END IF;

    IF NOT has_schema_privilege(current_user, 'dispute', 'USAGE') THEN
        RAISE EXCEPTION 'Runtime role requires schema USAGE';
    END IF;

    IF has_schema_privilege(current_user, 'dispute', 'CREATE')
       OR has_schema_privilege(current_user, 'public', 'CREATE') THEN
        RAISE EXCEPTION 'Runtime role must not create schema objects';
    END IF;

    IF has_database_privilege(current_user, current_database(), 'CREATE')
       OR has_database_privilege(current_user, current_database(), 'TEMP') THEN
        RAISE EXCEPTION 'Runtime role has unexpected database privileges';
    END IF;

    IF to_regclass('dispute.flyway_schema_history') IS NULL THEN
        RAISE EXCEPTION 'Flyway history table is missing';
    END IF;

    IF has_table_privilege(
        current_user,
        'dispute.flyway_schema_history',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
        RAISE EXCEPTION 'Runtime role has access to Flyway history';
    END IF;

    RAISE NOTICE 'PASS: Runtime identity and privilege checks';
END
$$;

DO $$
BEGIN
    BEGIN
        EXECUTE 'CREATE TABLE dispute.runtime_permission_probe (id integer)';
        RAISE EXCEPTION 'Runtime CREATE TABLE unexpectedly succeeded';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Runtime CREATE TABLE denied';
    END;

    BEGIN
        PERFORM 1 FROM dispute.flyway_schema_history LIMIT 1;
        RAISE EXCEPTION 'Runtime migration-history read unexpectedly succeeded';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Runtime migration-history read denied';
    END;

    BEGIN
        EXECUTE 'UPDATE dispute.flyway_schema_history SET success = success WHERE false';
        RAISE EXCEPTION 'Runtime migration-history update unexpectedly succeeded';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: Runtime migration-history update denied';
    END;
END
$$;

ROLLBACK;