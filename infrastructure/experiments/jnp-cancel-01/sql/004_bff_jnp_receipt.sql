-- Candidate explicit owner-applied experiment artifact, never a startup migration.
CREATE TABLE bff_jnp_receipt (
 ticket_id uuid PRIMARY KEY, operation_key varchar(64) NOT NULL CHECK(operation_key ~ '^[a-f0-9]{64}$'),
 scope_hash varchar(64) NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'), evidence_id varchar(255) NOT NULL
);
CREATE FUNCTION bff_jnp_receipt_retained() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'BFF JNP receipts are retained' USING ERRCODE='23514'; END $$;
CREATE TRIGGER bff_jnp_receipt_retained BEFORE UPDATE OR DELETE OR TRUNCATE ON bff_jnp_receipt
 FOR EACH STATEMENT EXECUTE FUNCTION bff_jnp_receipt_retained();
REVOKE ALL ON bff_jnp_receipt FROM PUBLIC;
