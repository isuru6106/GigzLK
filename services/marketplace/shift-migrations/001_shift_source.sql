-- Additive, explicitly invoked owner migration. NOT in normal migrationPlan().
-- No grants, accepting callers, native runtime attachment or self-approved epoch.
CREATE TABLE marketplace_shift_control (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  owner_epoch uuid,
  retained_operation_limit integer NOT NULL DEFAULT 0 CHECK (retained_operation_limit >= 0),
  retained_operations integer NOT NULL DEFAULT 0 CHECK (retained_operations >= 0)
);
INSERT INTO marketplace_shift_control(id) VALUES(true);
CREATE TABLE marketplace_shift (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES marketplace_job(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,job_id)
);
CREATE TABLE marketplace_shift_version (
  shift_id uuid NOT NULL,
  job_id uuid NOT NULL,
  publisher_id uuid NOT NULL,
  native_revision integer NOT NULL CHECK(native_revision BETWEEN 1 AND 2147483647),
  job_revision integer NOT NULL CHECK(job_revision BETWEEN 1 AND 2147483647),
  owner_epoch uuid NOT NULL,
  shift_revision_token text COLLATE "C" NOT NULL UNIQUE CHECK (
    octet_length(shift_revision_token)=48 AND shift_revision_token ~ '^gzs1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  snapshot jsonb NOT NULL CHECK(snapshot=jsonb_build_object(
    'schemaVersion','GIGZLK_CREW_SHIFT_OWNER_V1','shiftId',shift_id::text,'jobId',job_id::text,
    'publisherAccountId',publisher_id::text,'jobRevision',job_revision,'nativeRevision',native_revision,'ownerEpoch',owner_epoch::text)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(shift_id,native_revision),
  FOREIGN KEY(shift_id,job_id) REFERENCES marketplace_shift(id,job_id) ON DELETE RESTRICT
);
CREATE TABLE marketplace_shift_current (
  shift_id uuid PRIMARY KEY REFERENCES marketplace_shift(id) ON DELETE RESTRICT,
  native_revision integer NOT NULL,
  FOREIGN KEY(shift_id,native_revision) REFERENCES marketplace_shift_version(shift_id,native_revision) ON DELETE RESTRICT
);
CREATE TABLE marketplace_shift_operation (
  caller_issuer text COLLATE "C" NOT NULL,
  caller_subject text COLLATE "C" NOT NULL,
  caller_audience text COLLATE "C" NOT NULL,
  caller_scope text COLLATE "C" NOT NULL,
  operation_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  grant_version integer NOT NULL CHECK(grant_version BETWEEN 1 AND 2147483647),
  actor_id uuid NOT NULL,
  publisher_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  job_id uuid NOT NULL,
  expected_native_revision integer NOT NULL CHECK(expected_native_revision BETWEEN 0 AND 2147483646),
  expected_job_revision integer NOT NULL CHECK(expected_job_revision BETWEEN 1 AND 2147483647),
  native_revision integer NOT NULL CHECK(native_revision=expected_native_revision+1),
  owner_epoch uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(caller_issuer,caller_subject,caller_audience,caller_scope,operation_id),
  UNIQUE(shift_id,native_revision),
  FOREIGN KEY(shift_id,native_revision) REFERENCES marketplace_shift_version(shift_id,native_revision) ON DELETE RESTRICT,
  FOREIGN KEY(shift_id,job_id) REFERENCES marketplace_shift(id,job_id) ON DELETE RESTRICT,
  CHECK(length(caller_issuer) BETWEEN 1 AND 255 AND caller_issuer=btrim(caller_issuer) AND caller_issuer !~ '[[:cntrl:]]'),
  CHECK(length(caller_subject) BETWEEN 1 AND 255 AND caller_subject=btrim(caller_subject) AND caller_subject !~ '[[:cntrl:]]'),
  CHECK(length(caller_audience) BETWEEN 1 AND 255 AND caller_audience=btrim(caller_audience) AND caller_audience !~ '[[:cntrl:]]'),
  CHECK(length(caller_scope) BETWEEN 1 AND 255 AND caller_scope=btrim(caller_scope) AND caller_scope !~ '[[:cntrl:]]')
);
CREATE INDEX marketplace_shift_job_idx ON marketplace_shift(job_id,id);
CREATE FUNCTION marketplace_shift_validate_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE c record; j record;
BEGIN
  EXECUTE format('SELECT enabled,owner_epoch FROM %I.marketplace_shift_control WHERE id=true FOR UPDATE',TG_TABLE_SCHEMA) INTO c;
  IF c.enabled IS DISTINCT FROM true OR c.owner_epoch IS DISTINCT FROM NEW.owner_epoch THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Shift control unavailable';
  END IF;
  EXECUTE format('SELECT publisher_id,revision,state FROM %I.marketplace_job WHERE id=$1 FOR SHARE',TG_TABLE_SCHEMA) INTO j USING NEW.job_id;
  IF j.publisher_id IS DISTINCT FROM NEW.publisher_id OR j.revision IS DISTINCT FROM NEW.job_revision OR j.state IS DISTINCT FROM 'OPEN' THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Shift owner snapshot mismatch';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER marketplace_shift_version_validate BEFORE INSERT ON marketplace_shift_version
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_validate_version();
CREATE FUNCTION marketplace_shift_reserve_operation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE saved record;
BEGIN
  EXECUTE format('UPDATE %I.marketplace_shift_control SET retained_operations=retained_operations+1 WHERE id=true AND enabled AND owner_epoch=$1 AND retained_operations<retained_operation_limit RETURNING id',TG_TABLE_SCHEMA) INTO saved USING NEW.owner_epoch;
  IF saved.id IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Shift retained capacity unavailable';
  END IF;
  EXECUTE format('SELECT 1 AS ok FROM %I.marketplace_shift_version WHERE shift_id=$1 AND native_revision=$2 AND publisher_id=$3 AND job_id=$4 AND job_revision=$5 AND owner_epoch=$6',TG_TABLE_SCHEMA)
    INTO saved USING NEW.shift_id,NEW.native_revision,NEW.publisher_id,NEW.job_id,NEW.expected_job_revision,NEW.owner_epoch;
  IF saved.ok IS DISTINCT FROM 1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Shift operation binding mismatch'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER marketplace_shift_operation_reserve BEFORE INSERT ON marketplace_shift_operation
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_reserve_operation();
CREATE FUNCTION marketplace_shift_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Shift owner history is immutable'; END; $$;
CREATE TRIGGER marketplace_shift_identity_immutable BEFORE UPDATE OR DELETE ON marketplace_shift
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_immutable();
CREATE TRIGGER marketplace_shift_version_immutable BEFORE UPDATE OR DELETE ON marketplace_shift_version
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_immutable();
CREATE TRIGGER marketplace_shift_operation_immutable BEFORE UPDATE OR DELETE ON marketplace_shift_operation
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_immutable();
CREATE FUNCTION marketplace_shift_advance_current() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.native_revision<>1 THEN RAISE EXCEPTION 'Initial shift version must be one'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Shift current reference must be retained'; END IF;
  IF NEW.shift_id<>OLD.shift_id OR NEW.native_revision<>OLD.native_revision+1 THEN RAISE EXCEPTION 'Shift current reference cannot rebind or skip'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER marketplace_shift_current_monotonic BEFORE INSERT OR UPDATE OR DELETE ON marketplace_shift_current
FOR EACH ROW EXECUTE FUNCTION marketplace_shift_advance_current();
