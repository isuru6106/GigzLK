-- Candidate isolated source/approval custody only. No accepting grants or ML attachment.
CREATE TABLE review_sentiment_approval (
 id uuid PRIMARY KEY, review_id uuid NOT NULL REFERENCES private_review_submission(id),
 owner_id uuid NOT NULL, policy_revision varchar(200) NOT NULL,
 payload_json text NOT NULL, payload_fingerprint varchar(64) NOT NULL,
 actor_scope varchar(300) NOT NULL, expires_at timestamptz(6) NOT NULL,
 code_revision varchar(100) NOT NULL, source_revision bigint NOT NULL CHECK(source_revision>0), created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(review_id,id)
);
CREATE TRIGGER review_sentiment_approval_history BEFORE UPDATE OR DELETE OR TRUNCATE
 ON review_sentiment_approval EXECUTE FUNCTION protect_private_review();
CREATE TABLE review_sentiment_source (
 review_id uuid PRIMARY KEY REFERENCES private_review_submission(id), owner_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>=0), policy_revision varchar(200) NOT NULL,
 approval_id uuid, deleted boolean NOT NULL DEFAULT false,
 FOREIGN KEY(review_id,approval_id) REFERENCES review_sentiment_approval(review_id,id)
);
CREATE TABLE review_sentiment_change (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 review_id uuid NOT NULL REFERENCES review_sentiment_source(review_id),
 owner_id uuid NOT NULL, revision bigint NOT NULL CHECK(revision>0),
 policy_revision varchar(200) NOT NULL,
 kind varchar(16) NOT NULL CHECK(kind IN('APPROVED','PURGE','DELETED')),
 created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(), UNIQUE(review_id,revision)
);
CREATE TRIGGER review_sentiment_change_history BEFORE UPDATE OR DELETE OR TRUNCATE
 ON review_sentiment_change EXECUTE FUNCTION protect_private_review();
CREATE TABLE review_sentiment_ack (
 consumer_scope varchar(300) NOT NULL, event_id uuid NOT NULL REFERENCES review_sentiment_change(event_id),
 created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(consumer_scope,event_id)
);
CREATE TRIGGER review_sentiment_ack_history BEFORE UPDATE OR DELETE OR TRUNCATE
 ON review_sentiment_ack EXECUTE FUNCTION protect_private_review();
CREATE FUNCTION review_sentiment_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Source fences cannot be removed'; END IF;
 IF NEW.review_id<>OLD.review_id OR NEW.owner_id<>OLD.owner_id OR NEW.revision<>OLD.revision+1
    OR (OLD.deleted AND (NOT NEW.deleted OR NEW.approval_id IS NOT NULL)) THEN
   RAISE EXCEPTION 'Invalid source fence transition';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER review_sentiment_source_fence BEFORE UPDATE OR DELETE
 ON review_sentiment_source FOR EACH ROW EXECUTE FUNCTION review_sentiment_source_guard();
CREATE TRIGGER review_sentiment_source_no_truncate BEFORE TRUNCATE
 ON review_sentiment_source EXECUTE FUNCTION review_sentiment_source_guard();
-- Native moderation already holds the submission row lock. Invalidate approval and
-- append a payload-free notice in that SAME transaction, including hide then republish.
CREATE FUNCTION invalidate_review_sentiment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE changed review_sentiment_source;
BEGIN
 UPDATE review_sentiment_source SET revision=revision+1,approval_id=NULL
   WHERE review_id=NEW.review_id RETURNING * INTO changed;
 IF FOUND THEN
   INSERT INTO review_sentiment_change(review_id,owner_id,revision,policy_revision,kind)
   VALUES(changed.review_id,changed.owner_id,changed.revision,changed.policy_revision,
          CASE WHEN changed.deleted THEN 'DELETED' ELSE 'PURGE' END);
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER review_sentiment_native_moderation AFTER INSERT ON private_review_moderation
 FOR EACH ROW EXECUTE FUNCTION invalidate_review_sentiment();
