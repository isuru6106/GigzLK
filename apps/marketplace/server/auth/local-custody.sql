-- Explicit migration-owner application to the isolated bff_phase3 schema only.
-- No startup DDL/grants, credentials, accepting controls or production migration.
CREATE TABLE bff_local_control(
 id integer PRIMARY KEY CHECK(id=1),enabled boolean NOT NULL DEFAULT false,
 restore_epoch uuid,max_records integer CHECK(max_records BETWEEN 1 AND 1000000),
 CHECK(NOT enabled OR (restore_epoch IS NOT NULL AND max_records IS NOT NULL)));
INSERT INTO bff_local_control(id) VALUES(1);
CREATE TABLE bff_local_operation(
 operation_id uuid PRIMARY KEY,context_id varchar(43) NOT NULL,context_epoch varchar(43) NOT NULL,
 action text NOT NULL CHECK(action IN('LOGIN','REGISTER','VERIFY_EMAIL','REQUEST_PASSWORD_RESET','CONFIRM_PASSWORD_RESET')),
 parent_operation_id uuid REFERENCES bff_local_operation(operation_id) ON DELETE RESTRICT,
 restore_epoch uuid NOT NULL,binding jsonb NOT NULL,admission jsonb,
 state text NOT NULL DEFAULT 'RESERVED' CHECK(state IN('RESERVED','PREPARED','ASSOCIATED','ACTIVE','CONFIRMED','DISABLED','UNCERTAIN')),
 commitment char(64),proof_deadline timestamptz(3),
 auth_context_id varchar(43),auth_epoch varchar(43),key_id text,ciphertext bytea,expires_at timestamptz(3),
 created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(context_id,action),UNIQUE(auth_context_id),
 CHECK(binding->>'operationId'=operation_id::text AND binding->>'contextBinding'=context_id AND binding->>'bffEpoch'=context_epoch),
 CHECK(binding->>'application'='MARKETPLACE'),
 CHECK(context_id ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$' AND context_epoch ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
 CHECK((commitment IS NULL AND proof_deadline IS NULL) OR(commitment ~ '^[0-9a-f]{64}$' AND proof_deadline IS NOT NULL)),
 CHECK(ciphertext IS NULL OR (octet_length(ciphertext) BETWEEN 29 AND 32768 AND action='LOGIN' AND state='ACTIVE' AND key_id IS NOT NULL AND auth_context_id IS NOT NULL AND auth_epoch IS NOT NULL AND expires_at IS NOT NULL)),
 CHECK(state<>'ACTIVE' OR ciphertext IS NOT NULL),CHECK(state<>'DISABLED' OR ciphertext IS NULL));
CREATE TABLE bff_local_receipt(
 operation_id uuid PRIMARY KEY REFERENCES bff_local_operation(operation_id) ON DELETE RESTRICT,
 session_digest char(64) UNIQUE NOT NULL,recovery_digest char(64) UNIQUE NOT NULL,
 expires_at timestamptz(3) NOT NULL,confirmed_at timestamptz(3),disabled_at timestamptz(3),
 CHECK(session_digest ~ '^[0-9a-f]{64}$' AND recovery_digest ~ '^[0-9a-f]{64}$'));
CREATE TABLE bff_local_csrf(
 digest char(64) PRIMARY KEY,operation_id uuid NOT NULL REFERENCES bff_local_operation(operation_id) ON DELETE RESTRICT,
 context_id varchar(43) NOT NULL,context_epoch varchar(43) NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz(3) NOT NULL,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes'),CHECK(digest ~ '^[0-9a-f]{64}$'));
CREATE FUNCTION bff_local_retain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Local BFF history retained'; END IF;
 IF TG_TABLE_NAME='bff_local_operation' THEN
  IF (NEW.operation_id,NEW.context_id,NEW.context_epoch,NEW.action,NEW.parent_operation_id,NEW.restore_epoch,NEW.binding,NEW.created_at)
    IS DISTINCT FROM (OLD.operation_id,OLD.context_id,OLD.context_epoch,OLD.action,OLD.parent_operation_id,OLD.restore_epoch,OLD.binding,OLD.created_at)
   OR (OLD.commitment IS NOT NULL AND (NEW.commitment,NEW.proof_deadline) IS DISTINCT FROM (OLD.commitment,OLD.proof_deadline))
   OR (OLD.admission IS NOT NULL AND NOT (OLD.state='PREPARED' AND NEW.state='ASSOCIATED') AND NEW.admission IS DISTINCT FROM OLD.admission)
   OR (OLD.state='PREPARED' AND NEW.state='ASSOCIATED' AND NEW.admission-'attemptId' IS DISTINCT FROM OLD.admission)
   OR (OLD.auth_context_id IS NOT NULL AND (NEW.auth_context_id,NEW.auth_epoch,NEW.key_id,NEW.expires_at) IS DISTINCT FROM (OLD.auth_context_id,OLD.auth_epoch,OLD.key_id,OLD.expires_at))
   OR (OLD.ciphertext IS NOT NULL AND NEW.ciphertext IS DISTINCT FROM OLD.ciphertext AND NOT(NEW.state='DISABLED' AND NEW.ciphertext IS NULL))
   OR NOT((OLD.state='RESERVED' AND NEW.state IN('RESERVED','PREPARED','CONFIRMED','UNCERTAIN')) OR
     (OLD.state='PREPARED' AND NEW.state IN('ASSOCIATED','UNCERTAIN')) OR (OLD.state='ASSOCIATED' AND NEW.state IN('ACTIVE','UNCERTAIN')) OR
     (OLD.state='ACTIVE' AND NEW.state='DISABLED') OR (OLD.state IN('CONFIRMED','DISABLED','UNCERTAIN') AND NEW IS NOT DISTINCT FROM OLD))
   THEN RAISE EXCEPTION 'Local BFF identity/transition immutable'; END IF;
 ELSE
  IF (NEW.operation_id,NEW.session_digest,NEW.recovery_digest,NEW.expires_at) IS DISTINCT FROM (OLD.operation_id,OLD.session_digest,OLD.recovery_digest,OLD.expires_at)
    OR (OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at)
    OR (OLD.disabled_at IS NOT NULL AND NEW.disabled_at IS DISTINCT FROM OLD.disabled_at)
   THEN RAISE EXCEPTION 'Local BFF receipt immutable'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bff_local_operation_retain BEFORE UPDATE OR DELETE ON bff_local_operation FOR EACH ROW EXECUTE FUNCTION bff_local_retain();
CREATE TRIGGER bff_local_operation_truncate BEFORE TRUNCATE ON bff_local_operation FOR EACH STATEMENT EXECUTE FUNCTION bff_local_retain();
CREATE TRIGGER bff_local_receipt_retain BEFORE UPDATE OR DELETE ON bff_local_receipt FOR EACH ROW EXECUTE FUNCTION bff_local_retain();
CREATE TRIGGER bff_local_receipt_truncate BEFORE TRUNCATE ON bff_local_receipt FOR EACH STATEMENT EXECUTE FUNCTION bff_local_retain();
CREATE FUNCTION bff_local_csrf_retain() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Local BFF CSRF retained'; END $$;
CREATE TRIGGER bff_local_csrf_retain BEFORE UPDATE OR DELETE ON bff_local_csrf FOR EACH ROW EXECUTE FUNCTION bff_local_csrf_retain();
CREATE TRIGGER bff_local_csrf_truncate BEFORE TRUNCATE ON bff_local_csrf FOR EACH STATEMENT EXECUTE FUNCTION bff_local_csrf_retain();
