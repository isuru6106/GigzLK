CREATE TABLE learning_assessment_version (
  id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  course_id uuid NOT NULL,
  course_revision integer NOT NULL,
  definition jsonb NOT NULL,
  PRIMARY KEY (id,version),
  FOREIGN KEY (course_id,course_revision) REFERENCES learning_course_version(course_id,revision)
);
CREATE TRIGGER learning_assessment_version_immutable BEFORE UPDATE OR DELETE ON learning_assessment_version
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TABLE learning_assessment_attempt (
  id uuid PRIMARY KEY,
  assessment_id uuid NOT NULL,
  assessment_version integer NOT NULL,
  learner_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('STARTED','SUBMITTED')),
  result jsonb,
  UNIQUE (id,learner_id),
  FOREIGN KEY (assessment_id,assessment_version) REFERENCES learning_assessment_version(id,version),
  CHECK ((state='SUBMITTED') = (result IS NOT NULL))
);
CREATE TABLE learning_assessment_operation (
  caller_scope text NOT NULL,
  operation_id uuid NOT NULL,
  binding text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (caller_scope,operation_id)
);
CREATE TABLE learning_assessment_audit (
  caller_scope text NOT NULL,
  operation_id uuid NOT NULL,
  action text NOT NULL,
  assessment_id uuid NOT NULL,
  assessment_version integer NOT NULL,
  learner_id uuid,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (caller_scope,operation_id),
  FOREIGN KEY (caller_scope,operation_id) REFERENCES learning_assessment_operation(caller_scope,operation_id),
  FOREIGN KEY (assessment_id,assessment_version) REFERENCES learning_assessment_version(id,version)
);
CREATE TRIGGER learning_assessment_operation_immutable BEFORE UPDATE OR DELETE ON learning_assessment_operation
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TRIGGER learning_assessment_audit_immutable BEFORE UPDATE OR DELETE ON learning_assessment_audit
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE FUNCTION learning_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR OLD.state='SUBMITTED' OR
    (NEW.id,NEW.assessment_id,NEW.assessment_version,NEW.learner_id)
    IS DISTINCT FROM (OLD.id,OLD.assessment_id,OLD.assessment_version,OLD.learner_id)
    OR NEW.state <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'Assessment attempt is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER learning_attempt_immutable BEFORE UPDATE OR DELETE ON learning_assessment_attempt
  FOR EACH ROW EXECUTE FUNCTION learning_attempt_guard();
