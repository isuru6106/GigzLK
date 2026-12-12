-- Owner-applied migration. Capture never dispatches Kafka or grants authority.
CREATE TABLE marketplace_event_control (
  id boolean PRIMARY KEY CHECK(id), enabled boolean NOT NULL DEFAULT false,
  retained_record_limit integer CHECK(retained_record_limit BETWEEN 1 AND 10000000),
  CHECK(NOT enabled OR retained_record_limit IS NOT NULL)
);
INSERT INTO marketplace_event_control(id) VALUES(true);
CREATE TABLE marketplace_event_outbox (
  event_id uuid PRIMARY KEY, event_type text NOT NULL CHECK(event_type IN ('job.published','application.submitted')),
  aggregate_id uuid NOT NULL, aggregate_version integer NOT NULL CHECK(aggregate_version>0), correlation_id uuid NOT NULL,
  occurred_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(), data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), sent_at timestamptz,
  claim_id uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(event_type,aggregate_id,aggregate_version),
  CHECK((claim_id IS NULL)=(lease_until IS NULL))
);
CREATE INDEX marketplace_event_pending ON marketplace_event_outbox(next_attempt_at,created_at) WHERE sent_at IS NULL;
CREATE FUNCTION marketplace_capture_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE capacity integer; allowed boolean; event_name text; payload jsonb; trace_id uuid;
BEGIN
  SELECT enabled,retained_record_limit INTO allowed,capacity FROM marketplace_event_control WHERE id=true FOR UPDATE;
  IF NOT FOUND OR NOT allowed OR (SELECT count(*) FROM marketplace_event_outbox)>=capacity THEN
    RAISE EXCEPTION 'Event custody unavailable' USING ERRCODE='53000';
  END IF;
  IF TG_TABLE_NAME='marketplace_job' THEN
    event_name='job.published';
    trace_id=NEW.request_id;
    payload=jsonb_build_object('jobId',NEW.id,'publisherAccountId',NEW.publisher_id,'revision',NEW.revision);
  ELSE
    event_name='application.submitted';
    trace_id=NEW.id;
    payload=jsonb_build_object('applicationId',NEW.id,'jobId',NEW.job_id,'workerAccountId',NEW.applicant_id,
      'jobRevision',NEW.job_revision,'revision',NEW.revision);
  END IF;
  INSERT INTO marketplace_event_outbox(event_id,event_type,aggregate_id,aggregate_version,correlation_id,data)
    VALUES(gen_random_uuid(),event_name,NEW.id,NEW.revision,trace_id,payload);
  RETURN NEW;
END $$;
CREATE TRIGGER marketplace_job_published AFTER INSERT ON marketplace_job FOR EACH ROW EXECUTE FUNCTION marketplace_capture_event();
CREATE TRIGGER marketplace_application_submitted AFTER INSERT ON marketplace_application FOR EACH ROW EXECUTE FUNCTION marketplace_capture_event();
CREATE FUNCTION marketplace_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Event history retained' USING ERRCODE='23514'; END IF;
  IF (NEW.event_id,NEW.event_type,NEW.aggregate_id,NEW.aggregate_version,NEW.correlation_id,NEW.occurred_at,NEW.data,NEW.created_at)
    IS DISTINCT FROM (OLD.event_id,OLD.event_type,OLD.aggregate_id,OLD.aggregate_version,OLD.correlation_id,OLD.occurred_at,OLD.data,OLD.created_at)
    OR (OLD.sent_at IS NOT NULL AND NEW IS DISTINCT FROM OLD) OR NEW.attempts<OLD.attempts THEN
    RAISE EXCEPTION 'Event identity immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER marketplace_event_immutable BEFORE UPDATE OR DELETE ON marketplace_event_outbox FOR EACH ROW EXECUTE FUNCTION marketplace_event_immutable();
CREATE TRIGGER marketplace_event_no_truncate BEFORE TRUNCATE ON marketplace_event_outbox FOR EACH STATEMENT EXECUTE FUNCTION marketplace_event_immutable();
REVOKE ALL ON marketplace_event_control,marketplace_event_outbox FROM PUBLIC;
