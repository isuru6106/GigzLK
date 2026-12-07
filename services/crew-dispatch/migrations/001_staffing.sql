CREATE TABLE crew_staffing_request (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL, shift_id uuid NOT NULL,
  shift_revision text NOT NULL, roles jsonb NOT NULL,
  state text NOT NULL CHECK(state IN ('OPEN','CANCELLED')),
  revision integer NOT NULL CHECK(revision>0)
);
CREATE TABLE crew_invitation (
  id uuid PRIMARY KEY, batch_id uuid NOT NULL,
  request_id uuid NOT NULL REFERENCES crew_staffing_request(id),
  role_id uuid NOT NULL, worker_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('INVITED','DECLINED','EXPIRED','CANCELLED','ACCEPTED_PENDING_ASSIGNMENT')),
  expires_at timestamptz NOT NULL, recipient_snapshot jsonb NOT NULL,
  UNIQUE(request_id,role_id,worker_id)
);
CREATE INDEX crew_invitation_request_role ON crew_invitation(request_id,role_id,state);
CREATE TABLE crew_operation (
  caller_scope text NOT NULL, operation_id uuid NOT NULL,
  binding text NOT NULL, result jsonb NOT NULL,
  PRIMARY KEY(caller_scope,operation_id)
);
CREATE TABLE crew_audit (
  caller_scope text NOT NULL, operation_id uuid NOT NULL,
  request_id uuid NOT NULL REFERENCES crew_staffing_request(id),
  actor_id uuid NOT NULL, action text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(caller_scope,operation_id),
  FOREIGN KEY(caller_scope,operation_id) REFERENCES crew_operation(caller_scope,operation_id)
);
CREATE FUNCTION crew_preserve_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Crew history is immutable'; END;
$$;
CREATE TRIGGER crew_operation_immutable BEFORE UPDATE OR DELETE ON crew_operation
  FOR EACH ROW EXECUTE FUNCTION crew_preserve_history();
CREATE TRIGGER crew_audit_immutable BEFORE UPDATE OR DELETE ON crew_audit
  FOR EACH ROW EXECUTE FUNCTION crew_preserve_history();
