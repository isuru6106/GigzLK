-- REVIEW CANDIDATE ONLY: not in migrationPlan(), never applied by startup.
-- No runtime grants, writer, receiving route or independent restore authority.
CREATE TABLE marketplace_shift (
    id uuid PRIMARY KEY,
    job_id uuid NOT NULL REFERENCES marketplace_job(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE marketplace_shift_version (
    shift_id uuid NOT NULL REFERENCES marketplace_shift(id) ON DELETE RESTRICT,
    native_revision integer NOT NULL CHECK (native_revision BETWEEN 1 AND 2147483647),
    job_revision integer NOT NULL CHECK (job_revision BETWEEN 1 AND 2147483647),
    owner_epoch uuid NOT NULL,
    -- Owner-private snapshot; its business schema/writer is separately reviewed.
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND snapshot <> '{}'::jsonb),
    shift_revision_token text COLLATE "C" NOT NULL UNIQUE
      CHECK (octet_length(shift_revision_token) = 48 AND shift_revision_token ~ '^gzs1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (shift_id, native_revision)
);

CREATE TABLE marketplace_shift_current (
    shift_id uuid PRIMARY KEY REFERENCES marketplace_shift(id) ON DELETE RESTRICT,
    native_revision integer NOT NULL,
    FOREIGN KEY (shift_id, native_revision)
      REFERENCES marketplace_shift_version(shift_id, native_revision) ON DELETE RESTRICT
);

CREATE INDEX marketplace_shift_job ON marketplace_shift(job_id, id);

CREATE FUNCTION marketplace_shift_preserve_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Shift identity and versions are immutable';
END;
$$;
CREATE TRIGGER marketplace_shift_identity_immutable BEFORE UPDATE OR DELETE ON marketplace_shift
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_preserve_history();
CREATE TRIGGER marketplace_shift_version_immutable BEFORE UPDATE OR DELETE ON marketplace_shift_version
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_preserve_history();

CREATE FUNCTION marketplace_shift_advance_current() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Current shift reference must be retained';
    END IF;
    IF NEW.shift_id <> OLD.shift_id OR NEW.native_revision <= OLD.native_revision THEN
        RAISE EXCEPTION 'Current shift version cannot rewind or rebind';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER marketplace_shift_current_monotonic BEFORE UPDATE OR DELETE ON marketplace_shift_current
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_advance_current();
