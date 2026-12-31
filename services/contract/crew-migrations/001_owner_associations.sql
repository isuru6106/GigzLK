-- Explicit additive owner migration, NOT in normal migrationPlan/startup.
-- No caller/grant provisioning, receiver attachment or active epoch is installed.
CREATE TABLE contract_crew_control (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false,
 owner_epoch uuid, retained_limit integer NOT NULL DEFAULT 0 CHECK(retained_limit>=0),
 retained_operations integer NOT NULL DEFAULT 0 CHECK(retained_operations>=0)
);
INSERT INTO contract_crew_control(id) VALUES(true);
CREATE TABLE contract_crew_operation (
 caller_issuer text COLLATE "C" NOT NULL,caller_subject text COLLATE "C" NOT NULL,
 caller_audience text COLLATE "C" NOT NULL,caller_scope text COLLATE "C" NOT NULL,
 operation_id uuid NOT NULL,work jsonb NOT NULL,actor_id uuid NOT NULL,publisher_id uuid NOT NULL,
 owner_epoch uuid NOT NULL,grant_id uuid NOT NULL,grant_version integer NOT NULL CHECK(grant_version>0),
 PRIMARY KEY(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id),
 CHECK(work ?& ARRAY['callerScope','operationId','requestId','invitationId','requesterId','workerId','roleId','shiftId','shiftRevision']),
 CHECK((work-ARRAY['callerScope','operationId','requestId','invitationId','requesterId','workerId','roleId','shiftId','shiftRevision'])='{}'::jsonb),
 CHECK(work->>'callerScope'=caller_scope AND work->>'operationId'=operation_id::text AND octet_length(work::text)<=4096),
 CHECK(length(caller_issuer) BETWEEN 1 AND 255 AND caller_issuer=btrim(caller_issuer) AND caller_issuer !~ '[[:cntrl:]]'),
 CHECK(length(caller_subject) BETWEEN 1 AND 255 AND caller_subject=btrim(caller_subject) AND caller_subject !~ '[[:cntrl:]]'),
 CHECK(length(caller_audience) BETWEEN 1 AND 255 AND caller_audience=btrim(caller_audience) AND caller_audience !~ '[[:cntrl:]]'),
 CHECK(length(caller_scope) BETWEEN 1 AND 255 AND caller_scope=btrim(caller_scope) AND caller_scope !~ '[[:cntrl:]]')
);
-- REVIEW CANDIDATE ONLY: not in migrationPlan(), never applied by startup.
-- These constraints preserve facts; they grant no caller/session/dispatch authority.
ALTER TABLE accepted_contract ADD CONSTRAINT accepted_contract_crew_owner_key
    UNIQUE (id, assignment_id, source_offer_id, publisher_id, worker_id);

CREATE TABLE contract_crew_revision_binding (
    contract_id uuid PRIMARY KEY,
    assignment_id uuid NOT NULL,
    offer_id uuid NOT NULL,
    publisher_id uuid NOT NULL,
    worker_id uuid NOT NULL,
    -- Native Contracts currently projects both immutable owner versions as 1.
    assignment_revision integer NOT NULL CHECK (assignment_revision = 1),
    accepted_contract_revision integer NOT NULL CHECK (accepted_contract_revision = 1),
    assignment_token text COLLATE "C" NOT NULL UNIQUE
      CHECK (octet_length(assignment_token) = 48 AND assignment_token ~ '^gza1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
    accepted_contract_token text COLLATE "C" NOT NULL UNIQUE
      CHECK (octet_length(accepted_contract_token) = 48 AND accepted_contract_token ~ '^gzc1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
    owner_epoch uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (contract_id, assignment_id, offer_id, publisher_id, worker_id)
      REFERENCES accepted_contract(id, assignment_id, source_offer_id, publisher_id, worker_id) ON DELETE RESTRICT,
    UNIQUE (contract_id, assignment_id, offer_id, publisher_id, worker_id,
      assignment_revision, accepted_contract_revision, assignment_token, accepted_contract_token, owner_epoch)
);

CREATE TABLE contract_crew_owner_association (
    caller_issuer text COLLATE "C" NOT NULL CHECK (length(caller_issuer) BETWEEN 1 AND 255 AND caller_issuer = btrim(caller_issuer) AND caller_issuer !~ '[[:cntrl:]]'),
    caller_subject text COLLATE "C" NOT NULL CHECK (length(caller_subject) BETWEEN 1 AND 255 AND caller_subject = btrim(caller_subject) AND caller_subject !~ '[[:cntrl:]]'),
    caller_audience text COLLATE "C" NOT NULL CHECK (length(caller_audience) BETWEEN 1 AND 255 AND caller_audience = btrim(caller_audience) AND caller_audience !~ '[[:cntrl:]]'),
    caller_scope text COLLATE "C" NOT NULL CHECK (length(caller_scope) BETWEEN 1 AND 255 AND caller_scope = btrim(caller_scope) AND caller_scope !~ '[[:cntrl:]]'),
    operation_id uuid NOT NULL,
    request_id uuid NOT NULL,
    invitation_id uuid NOT NULL,
    requester_id uuid NOT NULL,
    role_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    native_shift_revision integer NOT NULL CHECK (native_shift_revision BETWEEN 1 AND 2147483647),
    shift_revision_token text COLLATE "C" NOT NULL
      CHECK (octet_length(shift_revision_token) = 48 AND shift_revision_token ~ '^gzs1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
    shift_owner_epoch uuid NOT NULL,
    job_id uuid NOT NULL,
    job_revision integer NOT NULL CHECK (job_revision BETWEEN 1 AND 2147483647),
    application_id uuid NOT NULL,
    application_revision integer NOT NULL CHECK (application_revision BETWEEN 1 AND 2147483647),
    offer_id uuid NOT NULL,
    offer_revision integer NOT NULL CHECK (offer_revision BETWEEN 1 AND 2147483647),
    contract_id uuid NOT NULL,
    assignment_id uuid NOT NULL UNIQUE,
    publisher_id uuid NOT NULL,
    worker_id uuid NOT NULL,
    assignment_revision integer NOT NULL,
    accepted_contract_revision integer NOT NULL,
    assignment_token text COLLATE "C" NOT NULL,
    accepted_contract_token text COLLATE "C" NOT NULL,
    contract_owner_epoch uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (caller_issuer, caller_subject, caller_audience, caller_scope, operation_id),
    UNIQUE (caller_issuer, caller_subject, caller_audience, caller_scope, invitation_id),
    FOREIGN KEY (contract_id, assignment_id, offer_id, publisher_id, worker_id,
      assignment_revision, accepted_contract_revision, assignment_token, accepted_contract_token, contract_owner_epoch)
      REFERENCES contract_crew_revision_binding(contract_id, assignment_id, offer_id, publisher_id, worker_id,
        assignment_revision, accepted_contract_revision, assignment_token, accepted_contract_token, owner_epoch) ON DELETE RESTRICT
);

-- The accepted snapshot is local and immutable. Check copied owner facts too;
-- Marketplace/shift references cannot have cross-database foreign keys.
CREATE FUNCTION contract_crew_check_owner_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
    accepted jsonb;
BEGIN
    EXECUTE format('SELECT payload FROM %I.accepted_contract WHERE id=$1', TG_TABLE_SCHEMA)
      INTO accepted USING NEW.contract_id;
    IF accepted IS NULL
       OR accepted->>'offerId' IS DISTINCT FROM NEW.offer_id::text
       OR accepted->>'jobId' IS DISTINCT FROM NEW.job_id::text
       OR accepted->>'applicationId' IS DISTINCT FROM NEW.application_id::text
       OR accepted->>'publisherId' IS DISTINCT FROM NEW.publisher_id::text
       OR accepted->>'workerId' IS DISTINCT FROM NEW.worker_id::text
       OR jsonb_typeof(accepted->'jobRevision') IS DISTINCT FROM 'number'
       OR jsonb_typeof(accepted->'applicationRevision') IS DISTINCT FROM 'number'
       OR jsonb_typeof(accepted->'offerRevision') IS DISTINCT FROM 'number'
       OR accepted->>'jobRevision' IS DISTINCT FROM NEW.job_revision::text
       OR accepted->>'applicationRevision' IS DISTINCT FROM NEW.application_revision::text
       OR accepted->>'offerRevision' IS DISTINCT FROM NEW.offer_revision::text THEN
        RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Crew association owner snapshot mismatch';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER contract_crew_association_snapshot BEFORE INSERT ON contract_crew_owner_association
FOR EACH ROW EXECUTE FUNCTION contract_crew_check_owner_snapshot();

CREATE FUNCTION contract_crew_preserve_association() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Crew owner association and revision bindings are immutable';
END;
$$;
CREATE TRIGGER contract_crew_revision_immutable BEFORE UPDATE OR DELETE ON contract_crew_revision_binding
FOR EACH ROW EXECUTE FUNCTION contract_crew_preserve_association();
CREATE TRIGGER contract_crew_association_immutable BEFORE UPDATE OR DELETE ON contract_crew_owner_association
FOR EACH ROW EXECUTE FUNCTION contract_crew_preserve_association();

ALTER TABLE contract_crew_control ADD COLUMN decision_limit integer NOT NULL DEFAULT 0 CHECK(decision_limit>=0);
ALTER TABLE contract_crew_revision_binding ADD COLUMN accepted_snapshot jsonb NOT NULL;
ALTER TABLE contract_crew_owner_association ADD COLUMN command jsonb NOT NULL CHECK(jsonb_typeof(command)='object');
ALTER TABLE contract_crew_owner_association ADD COLUMN writer_grant_id uuid NOT NULL;
ALTER TABLE contract_crew_owner_association ADD COLUMN writer_grant_version integer NOT NULL CHECK(writer_grant_version>0);
ALTER TABLE contract_crew_owner_association ADD CONSTRAINT contract_crew_operation_fk
 FOREIGN KEY(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id)
 REFERENCES contract_crew_operation(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id) ON DELETE RESTRICT;
CREATE TABLE contract_crew_decision (
 caller_issuer text COLLATE "C" NOT NULL,caller_subject text COLLATE "C" NOT NULL,
 caller_audience text COLLATE "C" NOT NULL,caller_scope text COLLATE "C" NOT NULL,operation_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),state text NOT NULL CHECK(state IN('PENDING','UNKNOWN','REJECTED','CONFIRMED')),
 receipt_id uuid NOT NULL UNIQUE,receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object'),
 no_late_confirmation boolean NOT NULL,grant_id uuid NOT NULL,grant_version integer NOT NULL CHECK(grant_version>0),
 PRIMARY KEY(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id,revision),
 FOREIGN KEY(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id)
 REFERENCES contract_crew_operation(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id) ON DELETE RESTRICT,
 CHECK(no_late_confirmation=(state='REJECTED')),
 CHECK(receipt->>'receiptId'=receipt_id::text AND receipt->>'state'=state)
);
CREATE FUNCTION contract_crew_reserve_operation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE saved record;
BEGIN
 EXECUTE format('UPDATE %I.contract_crew_control SET retained_operations=retained_operations+1 WHERE id=true AND enabled AND owner_epoch=$1 AND retained_operations<retained_limit RETURNING id',TG_TABLE_SCHEMA) INTO saved USING NEW.owner_epoch;
 IF saved.id IS DISTINCT FROM true THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew retained capacity unavailable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER contract_crew_operation_capacity BEFORE INSERT ON contract_crew_operation FOR EACH ROW EXECUTE FUNCTION contract_crew_reserve_operation();
CREATE TRIGGER contract_crew_operation_immutable BEFORE UPDATE OR DELETE ON contract_crew_operation FOR EACH ROW EXECUTE FUNCTION contract_crew_preserve_association();
CREATE TRIGGER contract_crew_decision_immutable BEFORE UPDATE OR DELETE ON contract_crew_decision FOR EACH ROW EXECUTE FUNCTION contract_crew_preserve_association();
CREATE FUNCTION contract_crew_validate_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE saved record; body jsonb;
BEGIN
 EXECUTE format('SELECT enabled,owner_epoch FROM %I.contract_crew_control WHERE id=true FOR UPDATE',TG_TABLE_SCHEMA) INTO saved;
 IF saved.enabled IS DISTINCT FROM true OR saved.owner_epoch IS DISTINCT FROM NEW.owner_epoch THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew control unavailable'; END IF;
 EXECUTE format('SELECT payload FROM %I.accepted_contract WHERE id=$1',TG_TABLE_SCHEMA) INTO body USING NEW.contract_id;
 IF body IS DISTINCT FROM NEW.accepted_snapshot THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew native snapshot mismatch'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER contract_crew_revision_snapshot BEFORE INSERT ON contract_crew_revision_binding FOR EACH ROW EXECUTE FUNCTION contract_crew_validate_revision();
CREATE FUNCTION contract_crew_guard_association() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE saved record; original record; last_state text; expected jsonb; expected_command jsonb;
BEGIN
 EXECUTE format('SELECT enabled,owner_epoch FROM %I.contract_crew_control WHERE id=true FOR UPDATE',TG_TABLE_SCHEMA) INTO saved;
 IF saved.enabled IS DISTINCT FROM true OR saved.owner_epoch IS DISTINCT FROM NEW.contract_owner_epoch THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew control unavailable'; END IF;
 EXECUTE format('SELECT work,publisher_id,owner_epoch FROM %I.contract_crew_operation WHERE caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5',TG_TABLE_SCHEMA)
 INTO original USING NEW.caller_issuer,NEW.caller_subject,NEW.caller_audience,NEW.caller_scope,NEW.operation_id;
 expected=jsonb_build_object('callerScope',NEW.caller_scope,'operationId',NEW.operation_id::text,'requestId',NEW.request_id::text,'invitationId',NEW.invitation_id::text,'requesterId',NEW.requester_id::text,'workerId',NEW.worker_id::text,'roleId',NEW.role_id::text,'shiftId',NEW.shift_id::text,'shiftRevision',NEW.shift_revision_token);
 expected_command=jsonb_build_object('work',expected,'shift',jsonb_build_object('shiftId',NEW.shift_id::text,'jobId',NEW.job_id::text,'jobRevision',NEW.job_revision,'nativeRevision',NEW.native_shift_revision,'shiftRevision',NEW.shift_revision_token,'ownerEpoch',NEW.shift_owner_epoch::text),'applicationId',NEW.application_id::text,'applicationRevision',NEW.application_revision,'offerId',NEW.offer_id::text,'offerRevision',NEW.offer_revision);
 IF original.work IS DISTINCT FROM expected OR original.publisher_id IS DISTINCT FROM NEW.publisher_id OR original.owner_epoch IS DISTINCT FROM NEW.contract_owner_epoch
 OR NEW.command IS DISTINCT FROM expected_command THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew original binding mismatch'; END IF;
 EXECUTE format('SELECT state FROM %I.contract_crew_decision WHERE caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5 ORDER BY revision DESC LIMIT 1',TG_TABLE_SCHEMA)
 INTO last_state USING NEW.caller_issuer,NEW.caller_subject,NEW.caller_audience,NEW.caller_scope,NEW.operation_id;
 IF last_state IN('REJECTED','CONFIRMED') THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew operation is terminal'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER contract_crew_association_guard BEFORE INSERT ON contract_crew_owner_association FOR EACH ROW EXECUTE FUNCTION contract_crew_guard_association();
CREATE FUNCTION contract_crew_guard_decision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE c record; original record; previous record; associated boolean;
BEGIN
 EXECUTE format('SELECT enabled,owner_epoch,decision_limit FROM %I.contract_crew_control WHERE id=true FOR UPDATE',TG_TABLE_SCHEMA) INTO c;
 EXECUTE format('SELECT work,publisher_id,owner_epoch FROM %I.contract_crew_operation WHERE caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5',TG_TABLE_SCHEMA)
 INTO original USING NEW.caller_issuer,NEW.caller_subject,NEW.caller_audience,NEW.caller_scope,NEW.operation_id;
 IF c.enabled IS DISTINCT FROM true OR c.owner_epoch IS DISTINCT FROM original.owner_epoch OR NEW.receipt->'work' IS DISTINCT FROM original.work
 OR NEW.receipt->>'ownerEpoch' IS DISTINCT FROM original.owner_epoch::text OR NEW.receipt->>'publisherAccountId' IS DISTINCT FROM original.publisher_id::text
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew decision authority mismatch'; END IF;
 EXECUTE format('SELECT revision,state FROM %I.contract_crew_decision WHERE caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5 ORDER BY revision DESC LIMIT 1',TG_TABLE_SCHEMA)
 INTO previous USING NEW.caller_issuer,NEW.caller_subject,NEW.caller_audience,NEW.caller_scope,NEW.operation_id;
 IF previous.state IN('CONFIRMED','REJECTED') OR NEW.revision<>coalesce(previous.revision,0)+1 OR NEW.revision>c.decision_limit
 OR (NEW.state='UNKNOWN' AND previous.revision IS NULL) OR (NEW.state='PENDING' AND previous.revision IS NOT NULL)
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew decision transition denied'; END IF;
 EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I.contract_crew_owner_association WHERE caller_issuer=$1 AND caller_subject=$2 AND caller_audience=$3 AND caller_scope=$4 AND operation_id=$5)',TG_TABLE_SCHEMA)
 INTO associated USING NEW.caller_issuer,NEW.caller_subject,NEW.caller_audience,NEW.caller_scope,NEW.operation_id;
 IF (NEW.state='CONFIRMED' AND NOT associated) OR (NEW.state<>'CONFIRMED' AND associated)
 OR (NEW.state='REJECTED' AND (NEW.receipt->>'noLateConfirmation' IS DISTINCT FROM 'true' OR NEW.receipt->>'fenceId' IS NULL))
 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Crew decision evidence unavailable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER contract_crew_decision_guard BEFORE INSERT ON contract_crew_decision FOR EACH ROW EXECUTE FUNCTION contract_crew_guard_decision();
