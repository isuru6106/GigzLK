CREATE TABLE learning_course (
  id uuid PRIMARY KEY,
  revision integer NOT NULL CHECK (revision > 0),
  state text NOT NULL CHECK (state IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  title text NOT NULL,
  lessons jsonb NOT NULL CHECK (jsonb_typeof(lessons) = 'array'),
  published_revision integer
);

CREATE TABLE learning_course_version (
  course_id uuid NOT NULL REFERENCES learning_course(id),
  revision integer NOT NULL CHECK (revision > 0),
  title text NOT NULL,
  lessons jsonb NOT NULL,
  PRIMARY KEY (course_id, revision)
);
ALTER TABLE learning_course ADD FOREIGN KEY (id, published_revision)
  REFERENCES learning_course_version(course_id, revision);

CREATE TABLE learning_catalog_operation (
  caller_scope text NOT NULL,
  operation_id uuid NOT NULL,
  binding text NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (caller_scope, operation_id)
);
CREATE TABLE learning_catalog_audit (
  caller_scope text NOT NULL,
  operation_id uuid NOT NULL,
  course_id uuid NOT NULL REFERENCES learning_course(id),
  action text NOT NULL,
  revision integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (caller_scope, operation_id),
  FOREIGN KEY (caller_scope, operation_id)
    REFERENCES learning_catalog_operation(caller_scope, operation_id)
);

CREATE FUNCTION learning_immutable_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Learning history is immutable';
END;
$$;
CREATE TRIGGER learning_version_immutable BEFORE UPDATE OR DELETE ON learning_course_version
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TRIGGER learning_operation_immutable BEFORE UPDATE OR DELETE ON learning_catalog_operation
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
CREATE TRIGGER learning_audit_immutable BEFORE UPDATE OR DELETE ON learning_catalog_audit
  FOR EACH ROW EXECUTE FUNCTION learning_immutable_history();
