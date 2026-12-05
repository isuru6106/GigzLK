ALTER TABLE marketplace_job ADD COLUMN capacity integer NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 1000);
ALTER TABLE marketplace_application DROP CONSTRAINT marketplace_application_state_check;
ALTER TABLE marketplace_application ADD CONSTRAINT marketplace_application_state_check
    CHECK (state IN ('SUBMITTED', 'SHORTLISTED', 'REJECTED', 'WITHDRAWN', 'ACCEPTED'));

CREATE TABLE marketplace_offer (
    id uuid PRIMARY KEY,
    request_id uuid NOT NULL,
    job_id uuid NOT NULL REFERENCES marketplace_job(id),
    application_id uuid NOT NULL REFERENCES marketplace_application(id),
    publisher_id uuid NOT NULL,
    worker_id uuid NOT NULL,
    job_revision integer NOT NULL,
    application_revision integer NOT NULL,
    terms text NOT NULL CHECK (char_length(terms) BETWEEN 1 AND 4000),
    gross_minor bigint NOT NULL CHECK (gross_minor BETWEEN 1 AND 2147483647),
    currency text NOT NULL CHECK (currency = 'LKR'),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'ACCEPTED', 'DECLINED')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    accepted_at timestamptz,
    UNIQUE (publisher_id, request_id),
    CHECK ((state = 'ACCEPTED') = (accepted_at IS NOT NULL)),
    CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX marketplace_accepted_application ON marketplace_offer(application_id) WHERE state = 'ACCEPTED';
CREATE INDEX marketplace_offer_capacity ON marketplace_offer(job_id) WHERE state = 'ACCEPTED';

CREATE TABLE marketplace_contract_handoff (
    offer_id uuid PRIMARY KEY REFERENCES marketplace_offer(id),
    payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION marketplace_preserve_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Accepted offer evidence is immutable';
END;
$$;
CREATE TRIGGER marketplace_handoff_immutable BEFORE UPDATE OR DELETE ON marketplace_contract_handoff
FOR EACH ROW EXECUTE FUNCTION marketplace_preserve_acceptance();

CREATE FUNCTION marketplace_offer_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND OLD.state = 'ACCEPTED' THEN
        RAISE EXCEPTION 'Accepted offer is immutable';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.state <> 'PENDING' OR
           (NEW.id, NEW.request_id, NEW.job_id, NEW.application_id, NEW.publisher_id,
            NEW.worker_id, NEW.job_revision, NEW.application_revision, NEW.terms,
            NEW.gross_minor, NEW.currency, NEW.expires_at, NEW.created_at)
           IS DISTINCT FROM
           (OLD.id, OLD.request_id, OLD.job_id, OLD.application_id, OLD.publisher_id,
            OLD.worker_id, OLD.job_revision, OLD.application_revision, OLD.terms,
            OLD.gross_minor, OLD.currency, OLD.expires_at, OLD.created_at)
        THEN RAISE EXCEPTION 'Offer terms are immutable'; END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER marketplace_offer_immutable BEFORE UPDATE OR DELETE ON marketplace_offer
FOR EACH ROW EXECUTE FUNCTION marketplace_offer_immutable();
