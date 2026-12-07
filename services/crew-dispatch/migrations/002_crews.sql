CREATE TABLE crew_group (
  id uuid PRIMARY KEY, leader_id uuid NOT NULL, name text NOT NULL,
  state text NOT NULL CHECK(state IN ('ACTIVE','ARCHIVED')),
  revision integer NOT NULL CHECK(revision>0)
);
CREATE TABLE crew_member (
  crew_id uuid NOT NULL REFERENCES crew_group(id), worker_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('INVITED','JOINED','DECLINED','LEFT','REMOVED')),
  PRIMARY KEY(crew_id,worker_id)
);
CREATE TABLE crew_group_audit (
  caller_scope text NOT NULL, operation_id uuid NOT NULL,
  crew_id uuid NOT NULL REFERENCES crew_group(id), actor_id uuid NOT NULL,
  action text NOT NULL, revision integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(caller_scope,operation_id),
  FOREIGN KEY(caller_scope,operation_id) REFERENCES crew_operation(caller_scope,operation_id)
);
CREATE TRIGGER crew_group_audit_immutable BEFORE UPDATE OR DELETE ON crew_group_audit
  FOR EACH ROW EXECUTE FUNCTION crew_preserve_history();
