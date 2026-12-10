-- Explicit isolated migration-owner artifact, NOT a normal Prisma migration.
CREATE TABLE jnp_domain_receipt (
  ticket_id uuid PRIMARY KEY,
  operation_key varchar(64) NOT NULL CHECK(operation_key ~ '^[a-f0-9]{64}$'),
  scope_hash varchar(64) NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'),
  evidence_id varchar(255) NOT NULL CHECK(length(evidence_id)>0),
  domain text NOT NULL CHECK(domain='AUTH_ADMISSION_CANCEL'),
  stage text NOT NULL CHECK(stage='AUTH_CANCEL'),
  auth_reference jsonb NOT NULL CHECK(jsonb_typeof(auth_reference)='object' AND octet_length(auth_reference::text)<=4096)
);
CREATE FUNCTION auth_domain_receipt_retained() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Auth ticket receipts are retained' USING ERRCODE='23514'; END $$;
CREATE TRIGGER auth_domain_receipt_retained BEFORE UPDATE OR DELETE OR TRUNCATE ON jnp_domain_receipt
  FOR EACH STATEMENT EXECUTE FUNCTION auth_domain_receipt_retained();
REVOKE ALL ON jnp_domain_receipt FROM PUBLIC;
