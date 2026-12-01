\set ON_ERROR_STOP on

-- Test bootstrap only. Run against the isolated temporary database.
-- Passwords are supplied through environment variables, not this file.
\getenv migration_password DISPUTE_MIGRATION_PASSWORD
\getenv runtime_password DISPUTE_DB_PASSWORD

BEGIN;

DO $$
BEGIN
    IF current_database() <> 'gigzlk_dispute_test' THEN
        RAISE EXCEPTION 'Bootstrap requires gigzlk_dispute_test';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_roles
        WHERE rolname IN ('dispute_migrator', 'dispute_runtime')
    ) THEN
        RAISE EXCEPTION 'Dispute test roles already exist; inspect before rerunning';
    END IF;
END
$$;

SELECT format(
    'CREATE ROLE dispute_migrator LOGIN PASSWORD %L
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
    :'migration_password'
) \gexec

SELECT format(
    'CREATE ROLE dispute_runtime LOGIN PASSWORD %L
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
    :'runtime_password'
) \gexec

REVOKE ALL ON DATABASE gigzlk_dispute_test FROM PUBLIC;

GRANT CONNECT ON DATABASE gigzlk_dispute_test
    TO dispute_migrator, dispute_runtime;

REVOKE ALL ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA dispute AUTHORIZATION dispute_migrator;

REVOKE ALL ON SCHEMA dispute FROM PUBLIC;
GRANT USAGE ON SCHEMA dispute TO dispute_runtime;

ALTER ROLE dispute_migrator
    IN DATABASE gigzlk_dispute_test
    SET search_path = dispute, pg_catalog;

ALTER ROLE dispute_runtime
    IN DATABASE gigzlk_dispute_test
    SET search_path = dispute, pg_catalog;

-- Table permissions will be granted explicitly by migrations.
-- No runtime membership in the migration role is granted.

COMMIT;