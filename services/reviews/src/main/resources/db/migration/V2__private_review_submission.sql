-- No public visibility, moderation acceptance or reputation change is implied.
CREATE TABLE private_review_submission (
 id uuid PRIMARY KEY,caller_scope varchar(300) NOT NULL,request_id uuid NOT NULL,
 assignment_id uuid NOT NULL,reviewer_id uuid NOT NULL,reviewee_id uuid NOT NULL,
 contract_id uuid NOT NULL,accepted_contract_revision bigint NOT NULL CHECK(accepted_contract_revision>0),
 completion_id uuid NOT NULL,policy_revision varchar(100) NOT NULL,duplicate_scope varchar(200) NOT NULL,
 rating integer NOT NULL,review_text varchar(4000) NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(caller_scope,request_id),UNIQUE(duplicate_scope)
);
CREATE TABLE private_review_outbox (
 event_id uuid PRIMARY KEY,review_id uuid NOT NULL UNIQUE REFERENCES private_review_submission(id),
 event_type text NOT NULL CHECK(event_type='review.private.recorded'),
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION protect_private_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Private review history is immutable'; END; $$;
CREATE TRIGGER private_review_history BEFORE UPDATE OR DELETE OR TRUNCATE ON private_review_submission EXECUTE FUNCTION protect_private_review();
CREATE TRIGGER private_review_event_history BEFORE UPDATE OR DELETE OR TRUNCATE ON private_review_outbox EXECUTE FUNCTION protect_private_review();
