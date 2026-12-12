-- Owner-applied migration. Capture never dispatches Kafka or grants authority.
CREATE TABLE contract_event_control (
  id boolean PRIMARY KEY CHECK(id), enabled boolean NOT NULL DEFAULT false,
  retained_record_limit integer CHECK(retained_record_limit BETWEEN 1 AND 10000000),
  CHECK(NOT enabled OR retained_record_limit IS NOT NULL)
);
INSERT INTO contract_event_control(id) VALUES(true);
CREATE TABLE contract_event_outbox (
  event_id uuid PRIMARY KEY, event_type text NOT NULL CHECK(event_type IN ('contract.activated','contract.completed')),
  aggregate_id uuid NOT NULL, aggregate_version integer NOT NULL CHECK(aggregate_version>0), correlation_id uuid NOT NULL,
  occurred_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(), data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), sent_at timestamptz,
  claim_id uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(event_type,aggregate_id,aggregate_version),
  CHECK((claim_id IS NULL)=(lease_until IS NULL))
);
CREATE INDEX contract_event_pending ON contract_event_outbox(next_attempt_at,created_at) WHERE sent_at IS NULL;
CREATE FUNCTION contract_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Event history retained' USING ERRCODE='23514'; END IF;
  IF (NEW.event_id,NEW.event_type,NEW.aggregate_id,NEW.aggregate_version,NEW.correlation_id,NEW.occurred_at,NEW.data,NEW.created_at)
    IS DISTINCT FROM (OLD.event_id,OLD.event_type,OLD.aggregate_id,OLD.aggregate_version,OLD.correlation_id,OLD.occurred_at,OLD.data,OLD.created_at)
    OR (OLD.sent_at IS NOT NULL AND NEW IS DISTINCT FROM OLD) OR NEW.attempts<OLD.attempts THEN
    RAISE EXCEPTION 'Event identity immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contract_event_immutable BEFORE UPDATE OR DELETE ON contract_event_outbox FOR EACH ROW EXECUTE FUNCTION contract_event_immutable();
CREATE TRIGGER contract_event_no_truncate BEFORE TRUNCATE ON contract_event_outbox FOR EACH STATEMENT EXECUTE FUNCTION contract_event_immutable();
REVOKE ALL ON contract_event_control,contract_event_outbox FROM PUBLIC;
