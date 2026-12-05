CREATE TABLE marketplace_job_draft (
    id uuid PRIMARY KEY,
    publisher_id uuid NOT NULL,
    request_id uuid NOT NULL,
    publication_request_id uuid NOT NULL,
    creation_snapshot jsonb NOT NULL,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 4000),
    budget_minor integer NOT NULL CHECK (budget_minor > 0),
    state text NOT NULL DEFAULT 'DRAFT' CHECK (state IN ('DRAFT', 'PUBLISHED')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    job_id uuid UNIQUE REFERENCES marketplace_job(id) ON DELETE RESTRICT,
    published_from_revision integer,
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (publisher_id, request_id),
    UNIQUE (publisher_id, publication_request_id),
    CHECK (job_id IS NULL OR job_id = id),
    CHECK (
      (state = 'DRAFT' AND job_id IS NULL AND published_from_revision IS NULL AND published_at IS NULL)
      OR (state = 'PUBLISHED' AND job_id IS NOT NULL AND published_from_revision IS NOT NULL AND published_from_revision > 0
          AND revision = published_from_revision + 1 AND published_at IS NOT NULL)
    )
);

CREATE INDEX marketplace_job_draft_owner ON marketplace_job_draft(publisher_id, id);

CREATE FUNCTION marketplace_preserve_draft_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.state = 'PUBLISHED' THEN
        RAISE EXCEPTION 'Published draft history is immutable';
    END IF;
    IF TG_OP = 'UPDATE' AND
       (NEW.id, NEW.publisher_id, NEW.request_id, NEW.publication_request_id,
        NEW.creation_snapshot, NEW.created_at) IS DISTINCT FROM
       (OLD.id, OLD.publisher_id, OLD.request_id, OLD.publication_request_id,
        OLD.creation_snapshot, OLD.created_at) THEN
        RAISE EXCEPTION 'Draft request identity is immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER marketplace_job_draft_identity BEFORE UPDATE OR DELETE ON marketplace_job_draft
FOR EACH ROW EXECUTE FUNCTION marketplace_preserve_draft_identity();
