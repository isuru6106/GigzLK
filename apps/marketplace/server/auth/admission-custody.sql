-- Isolated cancellation custody only. Apply as a migration owner to a NEW
-- database/schema; no application bootstrap migration or production grant.
CREATE TABLE bff_admission_control (
  id integer PRIMARY KEY CHECK (id = 1),
  epoch text NOT NULL,
  enabled boolean NOT NULL,
  max_records integer NOT NULL CHECK (max_records BETWEEN 1 AND 1000000)
);
CREATE TABLE bff_admission_custody (
  caller_issuer text NOT NULL,
  context_binding text NOT NULL,
  binding jsonb NOT NULL,
  admission jsonb,
  job_id uuid NOT NULL UNIQUE,
  lease_fence bigint NOT NULL DEFAULT 0 CHECK (lease_fence BETWEEN 0 AND 9007199254740991),
  lease_until timestamptz,
  custody_ciphertext bytea CHECK (octet_length(custody_ciphertext) <= 16384),
  disabled_at timestamptz,
  deleted_at timestamptz,
  recovery_pending boolean NOT NULL DEFAULT true,
  completed_at timestamptz,
  auth_status text CHECK (auth_status = 'AUTH_ADMISSION_CANCELLED'),
  PRIMARY KEY (caller_issuer, context_binding),
  CHECK (binding->>'callerIssuer' = caller_issuer AND binding->>'contextBinding' = context_binding),
  CHECK (binding->>'application' = 'MARKETPLACE'),
  CHECK (jsonb_typeof(binding) = 'object' AND octet_length(binding::text) <= 4096
    AND binding ?& ARRAY['callerIssuer','serviceAudience','application','contextBinding','operationId','bffEpoch','selectionGeneration','operationFence']
    AND binding - ARRAY['callerIssuer','serviceAudience','application','contextBinding','operationId','bffEpoch','selectionGeneration','operationFence'] = '{}'::jsonb),
  CHECK (admission IS NULL OR (jsonb_typeof(admission) = 'object' AND octet_length(admission::text) <= 512
    AND admission ?& ARRAY['namespaceId','epoch','attemptComponent']
    AND admission - ARRAY['namespaceId','epoch','attemptComponent'] = '{}'::jsonb)),
  CHECK (disabled_at IS NULL OR (deleted_at IS NOT NULL AND custody_ciphertext IS NULL)),
  CHECK (deleted_at IS NULL OR disabled_at IS NOT NULL),
  CHECK ((lease_fence=0 AND lease_until IS NULL) OR (lease_fence>0 AND lease_until IS NOT NULL)),
  CHECK ((completed_at IS NULL AND auth_status IS NULL AND recovery_pending)
    OR (completed_at IS NOT NULL AND auth_status = 'AUTH_ADMISSION_CANCELLED'
      AND NOT recovery_pending AND disabled_at IS NOT NULL AND admission IS NOT NULL))
);
CREATE FUNCTION bff_admission_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c bff_admission_control%ROWTYPE;
BEGIN
  SELECT * INTO c FROM bff_admission_control WHERE id=1 FOR UPDATE;
  IF NOT FOUND OR NOT c.enabled OR NEW.binding->>'bffEpoch' IS DISTINCT FROM c.epoch THEN
    RAISE EXCEPTION 'BFF custody unavailable';
  END IF;
  IF TG_OP='INSERT' THEN
    IF (SELECT count(*) FROM bff_admission_custody) >= c.max_records THEN
      RAISE EXCEPTION 'BFF custody capacity exhausted';
    END IF;
    IF NEW.disabled_at IS NOT NULL OR NEW.completed_at IS NOT NULL OR NEW.lease_fence<>0 OR NEW.lease_until IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid initial custody state';
    END IF;
  ELSE
    IF NEW.caller_issuer IS DISTINCT FROM OLD.caller_issuer OR NEW.context_binding IS DISTINCT FROM OLD.context_binding
      OR NEW.binding IS DISTINCT FROM OLD.binding OR NEW.job_id IS DISTINCT FROM OLD.job_id
      OR (OLD.admission IS NOT NULL AND NEW.admission IS DISTINCT FROM OLD.admission)
      OR (OLD.disabled_at IS NOT NULL AND NEW.admission IS DISTINCT FROM OLD.admission)
      OR (OLD.disabled_at IS NOT NULL AND NEW.disabled_at IS DISTINCT FROM OLD.disabled_at)
      OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at)
      OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at)
      OR (NOT OLD.recovery_pending AND NEW.recovery_pending)
      OR NEW.lease_fence<OLD.lease_fence OR NEW.lease_fence>OLD.lease_fence+1
      OR (NEW.lease_until IS DISTINCT FROM OLD.lease_until AND NEW.lease_fence<>OLD.lease_fence+1)
      OR (NEW.lease_fence<>OLD.lease_fence AND (NEW.disabled_at IS NULL OR NEW.lease_until<=clock_timestamp()))
      OR (NEW.completed_at IS DISTINCT FROM OLD.completed_at AND
        (NEW.lease_fence<>OLD.lease_fence OR NEW.lease_until IS NULL OR NEW.lease_until<=clock_timestamp())) THEN
      RAISE EXCEPTION 'Invalid custody transition';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bff_admission_guard BEFORE INSERT OR UPDATE ON bff_admission_custody
  FOR EACH ROW EXECUTE FUNCTION bff_admission_guard();
CREATE FUNCTION bff_admission_retain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Custody references must be retained'; END $$;
CREATE TRIGGER bff_admission_retain BEFORE DELETE OR TRUNCATE ON bff_admission_custody
  FOR EACH STATEMENT EXECUTE FUNCTION bff_admission_retain();
