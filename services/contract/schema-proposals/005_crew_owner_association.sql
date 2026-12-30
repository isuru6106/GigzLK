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
