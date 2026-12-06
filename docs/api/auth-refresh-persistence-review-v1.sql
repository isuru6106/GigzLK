-- REVIEW ONLY, revision 2, 6 December 2026. NOT an Auth migration.
-- Do not apply to shared/live databases. No grants, cleanup or runtime wiring.
-- Companion: auth-refresh-persistence-review-v1.md.
-- Candidate names/types/constraints await Member 4 review.
BEGIN;

-- Exact immutable parent binding, including original deadline and non-null
-- attempt ownership for NEW families. Existing sessions are not backfilled.
ALTER TABLE "AuthSession" ADD CONSTRAINT refresh_review_session_binding
  UNIQUE ("id", "accountId", "audience", "expiresAt", "loginAttemptId");
ALTER TABLE "AuthLoginAttempt" ADD CONSTRAINT refresh_review_attempt_binding
  UNIQUE ("id", "callerIssuer", "audience", "contextBinding");

CREATE TABLE auth_refresh_family (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL UNIQUE,
  account_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  audience "SessionAudience" NOT NULL CHECK (audience = 'MARKETPLACE'),
  caller_issuer varchar(255) NOT NULL CHECK
    (length(caller_issuer) > 0 AND btrim(caller_issuer) = caller_issuer),
  context_binding varchar(255) NOT NULL CHECK
    (length(context_binding) > 0 AND btrim(context_binding) = context_binding),
  issued_credential_version integer NOT NULL CHECK (issued_credential_version >= 1),
  current_generation integer NOT NULL CHECK (current_generation >= 0),
  created_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3) NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz(3),
  UNIQUE (id, expires_at),
  UNIQUE (id, session_id, caller_issuer, audience, context_binding),
  FOREIGN KEY (session_id, account_id, audience, expires_at, attempt_id)
    REFERENCES "AuthSession" ("id", "accountId", "audience", "expiresAt", "loginAttemptId")
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (attempt_id, caller_issuer, audience, context_binding)
    REFERENCES "AuthLoginAttempt" ("id", "callerIssuer", "audience", "contextBinding")
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TABLE auth_refresh_credential (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  generation integer NOT NULL CHECK (generation >= 0),
  digest_version varchar(32) NOT NULL CHECK (digest_version = 'gr1-sha256-v1'),
  digest text NOT NULL CHECK (length(digest) = 64 AND digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz(3) NOT NULL,
  expires_at timestamptz(3) NOT NULL CHECK (expires_at > created_at),
  consumed_at timestamptz(3),
  revoked_at timestamptz(3),
  successor_id uuid UNIQUE,
  successor_generation integer GENERATED ALWAYS AS
    (CASE WHEN successor_id IS NULL THEN NULL ELSE generation + 1 END) STORED,
  CHECK ((consumed_at IS NULL) = (successor_id IS NULL)),
  CHECK (consumed_at IS NULL OR consumed_at >= created_at),
  UNIQUE (digest_version, digest),
  UNIQUE (family_id, generation),
  UNIQUE (id, family_id, generation),
  UNIQUE (id, family_id, generation, successor_id),
  -- Deliberate equality: every credential uses the original family/session
  -- deadline, not merely a deadline less than it. No separate idle expiry.
  FOREIGN KEY (family_id, expires_at) REFERENCES auth_refresh_family (id, expires_at)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (successor_id, family_id, successor_generation)
    REFERENCES auth_refresh_credential (id, family_id, generation)
    ON UPDATE NO ACTION ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);

-- A family generation must have a corresponding credential at transaction end.
ALTER TABLE auth_refresh_family ADD CONSTRAINT refresh_review_current_generation
  FOREIGN KEY (id, current_generation)
  REFERENCES auth_refresh_credential (family_id, generation)
  ON UPDATE NO ACTION ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE auth_refresh_operation (
  caller_issuer varchar(255) NOT NULL,
  operation_id uuid NOT NULL, -- UUID is a candidate, exact wire format still OPEN.
  audience "SessionAudience" NOT NULL,
  context_binding varchar(255) NOT NULL,
  session_id uuid NOT NULL,
  family_id uuid NOT NULL,
  source_credential_id uuid NOT NULL UNIQUE,
  -- Generation 2147483647 is terminal for NEW rotations. Existing-operation
  -- lookup and revocation do not require source_generation < maximum.
  source_generation integer NOT NULL CHECK
    (source_generation >= 0 AND source_generation < 2147483647),
  target_generation integer NOT NULL CHECK (target_generation = source_generation + 1),
  successor_credential_id uuid NOT NULL UNIQUE,
  outcome varchar(16) NOT NULL CHECK (outcome = 'COMMITTED'),
  committed_at timestamptz(3) NOT NULL, -- transition timestamp, not physical COMMIT proof
  PRIMARY KEY (caller_issuer, operation_id),
  UNIQUE (source_credential_id, successor_credential_id),
  FOREIGN KEY (family_id, session_id, caller_issuer, audience, context_binding)
    REFERENCES auth_refresh_family (id, session_id, caller_issuer, audience, context_binding)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (source_credential_id, family_id, source_generation, successor_credential_id)
    REFERENCES auth_refresh_credential (id, family_id, generation, successor_id)
    ON UPDATE NO ACTION ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (successor_credential_id, family_id, target_generation)
    REFERENCES auth_refresh_credential (id, family_id, generation)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);

-- Every consumed source must have its exact operation at transaction end.
-- MATCH SIMPLE skips this requirement for an unconsumed (NULL successor) source.
ALTER TABLE auth_refresh_credential ADD CONSTRAINT refresh_review_consumed_operation
  FOREIGN KEY (id, successor_id)
  REFERENCES auth_refresh_operation (source_credential_id, successor_credential_id)
  ON UPDATE NO ACTION ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX refresh_review_family_account ON auth_refresh_family (account_id, audience, id);
CREATE INDEX refresh_review_family_attempt ON auth_refresh_family (attempt_id);
CREATE INDEX refresh_review_family_expiry ON auth_refresh_family (expires_at, id);
CREATE INDEX refresh_review_credential_expiry ON auth_refresh_credential (expires_at, id);
CREATE INDEX refresh_review_operation_family ON auth_refresh_operation (family_id, source_generation);
CREATE INDEX refresh_review_operation_session ON auth_refresh_operation (session_id);

-- Restrict mutation to irreversible state changes; preserve all binding columns.
-- Reject deletion entirely until retention/reference-release rules are reviewed.
CREATE FUNCTION refresh_review_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_TABLE_NAME = 'auth_refresh_operation' THEN
    RAISE EXCEPTION 'Refresh review history is immutable';
  END IF;
  IF TG_TABLE_NAME = 'auth_refresh_family' THEN
    IF (to_jsonb(NEW) - ARRAY['current_generation', 'revoked_at']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['current_generation', 'revoked_at']) OR
       NEW.current_generation::bigint NOT IN
         (OLD.current_generation::bigint, OLD.current_generation::bigint + 1) OR
       (OLD.revoked_at IS NOT NULL AND
         (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR
          NEW.current_generation <> OLD.current_generation)) THEN
      RAISE EXCEPTION 'Invalid refresh family transition';
    END IF;
  ELSE
    IF (to_jsonb(NEW) - ARRAY['consumed_at', 'successor_id', 'successor_generation', 'revoked_at']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['consumed_at', 'successor_id', 'successor_generation', 'revoked_at']) OR
       (OLD.consumed_at IS NOT NULL AND
         (NEW.consumed_at IS DISTINCT FROM OLD.consumed_at OR
          NEW.successor_id IS DISTINCT FROM OLD.successor_id)) OR
       (OLD.revoked_at IS NOT NULL AND
         (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR
          NEW.consumed_at IS DISTINCT FROM OLD.consumed_at OR
          NEW.successor_id IS DISTINCT FROM OLD.successor_id)) THEN
      RAISE EXCEPTION 'Invalid refresh credential transition';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER refresh_review_family_guard BEFORE UPDATE OR DELETE ON auth_refresh_family
  FOR EACH ROW EXECUTE FUNCTION refresh_review_guard();
CREATE TRIGGER refresh_review_credential_guard BEFORE UPDATE OR DELETE ON auth_refresh_credential
  FOR EACH ROW EXECUTE FUNCTION refresh_review_guard();
CREATE TRIGGER refresh_review_operation_guard BEFORE UPDATE OR DELETE ON auth_refresh_operation
  FOR EACH ROW EXECUTE FUNCTION refresh_review_guard();

-- All changes are rolled back even if this review file is executed manually.
-- This is NOT a syntax/concurrency test and does not make running it safe on live DBs.
ROLLBACK;
