CREATE TABLE learning_enrolment (
  course_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  published_revision integer NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  acknowledged_lessons uuid[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (course_id, learner_id),
  FOREIGN KEY (course_id, published_revision)
    REFERENCES learning_course_version(course_id, revision)
);
CREATE TABLE learning_progress_operation (
  caller_scope text NOT NULL,
  operation_id uuid NOT NULL,
  binding text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (caller_scope, operation_id)
);
CREATE TABLE learning_progress_audit (
  caller_scope text NOT NULL,
  operation_id uuid NOT NULL,
  course_id uuid NOT NULL,
  learner_id uuid NOT NULL,
  action text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (caller_scope, operation_id),
  FOREIGN KEY (caller_scope, operation_id)
    REFERENCES learning_progress_operation(caller_scope, operation_id),
  FOREIGN KEY (course_id, learner_id)
    REFERENCES learning_enrolment(course_id, learner_id)
);
CREATE TRIGGER learning_progress_operation_immutable BEFORE UPDATE OR DELETE ON learning_progress_operation
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TRIGGER learning_progress_audit_immutable BEFORE UPDATE OR DELETE ON learning_progress_audit
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
