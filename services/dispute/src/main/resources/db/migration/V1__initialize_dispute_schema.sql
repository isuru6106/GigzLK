-- The schema and roles are provisioned separately by an administrator.
-- This migration must execute as dispute_migrator.

DO $$
BEGIN
    IF current_user <> 'dispute_migrator' THEN
        RAISE EXCEPTION 'Migration requires dispute_migrator';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_namespace AS namespace
        JOIN pg_roles AS owner_role
            ON owner_role.oid = namespace.nspowner
        WHERE namespace.nspname = 'dispute'
          AND owner_role.rolname = 'dispute_migrator'
    ) THEN
        RAISE EXCEPTION 'Dispute schema ownership is incorrect';
    END IF;
END
$$;

REVOKE ALL ON SCHEMA dispute FROM PUBLIC;
REVOKE CREATE ON SCHEMA dispute FROM dispute_runtime;
GRANT USAGE ON SCHEMA dispute TO dispute_runtime;

COMMENT ON SCHEMA dispute IS
    'Dispute-owned persistence. Case tables and integrations are added separately.';