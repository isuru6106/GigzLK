ALTER TABLE learning_course ADD COLUMN thumbnail jsonb;
ALTER TABLE learning_course_version ADD COLUMN thumbnail jsonb;
CREATE TABLE learning_thumbnail_operation (
  caller_scope text NOT NULL, operation_id uuid NOT NULL, binding text NOT NULL,
  result jsonb NOT NULL, PRIMARY KEY(caller_scope,operation_id)
);
CREATE TRIGGER learning_thumbnail_operation_immutable BEFORE UPDATE OR DELETE ON learning_thumbnail_operation
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TABLE learning_badge (
  id uuid PRIMARY KEY, learner_id uuid NOT NULL,
  assessment_id uuid NOT NULL, assessment_version integer NOT NULL,
  attempt_id uuid NOT NULL UNIQUE,
  course_id uuid NOT NULL, course_revision integer NOT NULL,
  policy_version text NOT NULL,
  issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  revoked_at timestamptz, revocation_reason text,
  UNIQUE(learner_id,assessment_id,assessment_version),
  FOREIGN KEY(attempt_id,learner_id) REFERENCES learning_assessment_attempt(id,learner_id),
  FOREIGN KEY(assessment_id,assessment_version) REFERENCES learning_assessment_version(id,version),
  FOREIGN KEY(course_id,course_revision) REFERENCES learning_course_version(course_id,revision),
  CHECK(expires_at>issued_at),
  CHECK((revoked_at IS NULL)=(revocation_reason IS NULL))
);
CREATE TABLE learning_badge_operation (
  caller_scope text NOT NULL, operation_id uuid NOT NULL, binding text NOT NULL,
  result jsonb NOT NULL, PRIMARY KEY(caller_scope,operation_id)
);
CREATE TABLE learning_badge_audit (
  caller_scope text NOT NULL, operation_id uuid NOT NULL, badge_id uuid NOT NULL REFERENCES learning_badge(id),
  action text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(caller_scope,operation_id),
  FOREIGN KEY(caller_scope,operation_id) REFERENCES learning_badge_operation(caller_scope,operation_id)
);
CREATE TRIGGER learning_badge_operation_immutable BEFORE UPDATE OR DELETE ON learning_badge_operation
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TRIGGER learning_badge_audit_immutable BEFORE UPDATE OR DELETE ON learning_badge_audit
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE FUNCTION learning_badge_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR
    (to_jsonb(NEW)-ARRAY['revoked_at','revocation_reason']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['revoked_at','revocation_reason']) OR
    OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'Badge evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER learning_badge_immutable BEFORE UPDATE OR DELETE ON learning_badge
  FOR EACH ROW EXECUTE FUNCTION learning_badge_guard();
