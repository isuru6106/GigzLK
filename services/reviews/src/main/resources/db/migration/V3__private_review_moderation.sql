-- Isolated private projection only. PUBLISHED does not itself grant public or ML access.
CREATE TABLE private_review_moderation (
 review_id uuid NOT NULL REFERENCES private_review_submission(id),
 version bigint NOT NULL CHECK(version>0),
 caller_scope varchar(300) NOT NULL,
 request_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 policy_revision varchar(100) NOT NULL,
 previous_state varchar(16) NOT NULL CHECK(previous_state IN('PENDING','PUBLISHED','HIDDEN')),
 state varchar(16) NOT NULL CHECK(state IN('PENDING','PUBLISHED','HIDDEN')),
 created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(review_id,version), UNIQUE(caller_scope,request_id), CHECK(state<>previous_state)
);
CREATE TRIGGER private_review_moderation_history BEFORE UPDATE OR DELETE OR TRUNCATE
 ON private_review_moderation EXECUTE FUNCTION protect_private_review();
