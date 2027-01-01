-- Explicit operator invocation only; never applied by normal startup.
BEGIN;
CREATE TABLE chat_redaction_retry (
 conversation_id uuid NOT NULL,
 sequence bigint NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 3),
 claim_id uuid NOT NULL,
 next_attempt_at timestamptz NOT NULL,
 failure_reason text CHECK(failure_reason IN ('PUBLICATION_UNAVAILABLE','INVALID_REFERENCE','LEASE_EXPIRED')),
 last_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 quarantined_at timestamptz,
 PRIMARY KEY(conversation_id,sequence),
 FOREIGN KEY(conversation_id,sequence) REFERENCES chat_redaction_handoff(conversation_id,sequence),
 CHECK(quarantined_at IS NULL OR failure_reason IS NOT NULL)
);
CREATE FUNCTION chat_retry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Retry evidence cannot be removed'; END IF;
 IF OLD.quarantined_at IS NOT NULL OR NEW.conversation_id<>OLD.conversation_id
 OR NEW.sequence<>OLD.sequence OR NEW.attempts<OLD.attempts OR NEW.attempts>OLD.attempts+1
 OR (NEW.attempts=OLD.attempts AND NEW.claim_id<>OLD.claim_id)
 OR (NEW.attempts=OLD.attempts+1 AND OLD.next_attempt_at>clock_timestamp())
 OR NEW.last_attempt_at<OLD.last_attempt_at
 THEN RAISE EXCEPTION 'Invalid retry evidence transition'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER chat_retry_guard BEFORE UPDATE OR DELETE ON chat_redaction_retry FOR EACH ROW EXECUTE FUNCTION chat_retry_guard();
CREATE TRIGGER chat_retry_retained BEFORE TRUNCATE ON chat_redaction_retry FOR EACH STATEMENT EXECUTE FUNCTION chat_retained_guard();
COMMIT;
