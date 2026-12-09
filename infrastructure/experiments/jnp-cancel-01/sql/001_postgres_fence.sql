-- NEW separately administered fence database only. Explicit migration-owner DDL;
-- no application migration, bootstrap, credential provisioning or activation.
CREATE SCHEMA jnp_fence;
REVOKE ALL ON SCHEMA jnp_fence FROM PUBLIC;
CREATE TABLE jnp_fence.control (
  id boolean PRIMARY KEY CHECK(id), environment text NOT NULL,
  incarnation uuid NOT NULL, epoch uuid NOT NULL, revision bigint NOT NULL CHECK(revision>=0),
  max_active integer NOT NULL CHECK(max_active BETWEEN 1 AND 10000),
  active integer NOT NULL DEFAULT 0 CHECK(active BETWEEN 0 AND max_active)
);
CREATE TABLE jnp_fence.tickets (
  ticket_id uuid PRIMARY KEY, operation_key varchar(64) NOT NULL CHECK(operation_key ~ '^[a-f0-9]{64}$'),
  scope jsonb NOT NULL CHECK(jsonb_typeof(scope)='object' AND octet_length(scope::text)<=16384),
  scope_hash varchar(64) NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'),
  invocation_id varchar(255) NOT NULL, owner_fence bigint NOT NULL CHECK(owner_fence BETWEEN 1 AND 9007199254740991),
  stage varchar(64) NOT NULL, epoch uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('ACTIVE','UNCERTAIN','COMMIT_CONFIRMED','ROLLBACK_CONFIRMED')),
  evidence_id varchar(255), evidence_hash varchar(64),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  lease_id uuid, lease_version bigint NOT NULL DEFAULT 0 CHECK(lease_version>=0), lease_owner varchar(255), lease_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(), manual_review boolean NOT NULL DEFAULT false,
  UNIQUE(operation_key,invocation_id,owner_fence,stage),
  CHECK((state IN ('ACTIVE','UNCERTAIN') AND evidence_id IS NULL AND evidence_hash IS NULL) OR
    (state IN ('COMMIT_CONFIRMED','ROLLBACK_CONFIRMED') AND evidence_id IS NOT NULL AND evidence_hash ~ '^[a-f0-9]{64}$')),
  CHECK((lease_id IS NULL AND lease_owner IS NULL AND lease_until IS NULL) OR
    (lease_id IS NOT NULL AND lease_owner IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE UNIQUE INDEX jnp_unresolved_business ON jnp_fence.tickets(operation_key) WHERE state IN ('ACTIVE','UNCERTAIN');
CREATE INDEX jnp_recovery_due ON jnp_fence.tickets(next_attempt_at) WHERE state IN ('ACTIVE','UNCERTAIN') AND NOT manual_review;
CREATE TABLE jnp_fence.recovery_operations (
  caller varchar(255) NOT NULL, operation_id uuid NOT NULL, ticket_id uuid NOT NULL REFERENCES jnp_fence.tickets(ticket_id),
  binding_hash varchar(64) NOT NULL CHECK(binding_hash ~ '^[a-f0-9]{64}$'), result jsonb NOT NULL,
  PRIMARY KEY(caller,operation_id)
);
CREATE TABLE jnp_fence.epochs (epoch uuid PRIMARY KEY, revision bigint NOT NULL UNIQUE CHECK(revision>=0));
CREATE FUNCTION jnp_fence.retain() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,jnp_fence AS $$
BEGIN RAISE EXCEPTION 'Fence evidence is retained' USING ERRCODE='23514'; END $$;
CREATE FUNCTION jnp_fence.ticket_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,jnp_fence AS $$
BEGIN
  IF (to_jsonb(NEW)-ARRAY['state','evidence_id','evidence_hash','updated_at','attempts','lease_id','lease_version','lease_owner','lease_until','next_attempt_at','manual_review'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','evidence_id','evidence_hash','updated_at','attempts','lease_id','lease_version','lease_owner','lease_until','next_attempt_at','manual_review']) THEN
    RAISE EXCEPTION 'Original ticket ownership is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.state IN ('COMMIT_CONFIRMED','ROLLBACK_CONFIRMED') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Confirmed settlement is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.attempts<OLD.attempts OR NEW.lease_version<OLD.lease_version THEN
    RAISE EXCEPTION 'Recovery fencing cannot move backwards' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ticket_guard BEFORE UPDATE ON jnp_fence.tickets FOR EACH ROW EXECUTE FUNCTION jnp_fence.ticket_guard();
CREATE TRIGGER tickets_retained BEFORE DELETE OR TRUNCATE ON jnp_fence.tickets FOR EACH STATEMENT EXECUTE FUNCTION jnp_fence.retain();
CREATE TRIGGER operations_retained BEFORE UPDATE OR DELETE OR TRUNCATE ON jnp_fence.recovery_operations FOR EACH STATEMENT EXECUTE FUNCTION jnp_fence.retain();
CREATE TRIGGER epochs_retained BEFORE UPDATE OR DELETE OR TRUNCATE ON jnp_fence.epochs FOR EACH STATEMENT EXECUTE FUNCTION jnp_fence.retain();
REVOKE ALL ON ALL TABLES IN SCHEMA jnp_fence FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jnp_fence FROM PUBLIC;
