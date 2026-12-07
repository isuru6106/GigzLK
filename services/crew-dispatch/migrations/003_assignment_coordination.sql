ALTER TABLE crew_invitation ADD CONSTRAINT crew_invitation_request_identity UNIQUE(id,request_id);
CREATE TABLE crew_assignment_operation (
  caller_scope text NOT NULL, operation_id uuid NOT NULL,
  invitation_id uuid NOT NULL UNIQUE REFERENCES crew_invitation(id),
  request_id uuid NOT NULL REFERENCES crew_staffing_request(id),
  work jsonb NOT NULL, status text NOT NULL CHECK(status IN ('PREPARED','PENDING','UNKNOWN','CONFIRMED','REJECTED')),
  attempted boolean NOT NULL DEFAULT false, confirmation jsonb,
  lease_token uuid, lease_expires_at timestamptz,
  revision integer NOT NULL CHECK(revision>0),
  PRIMARY KEY(caller_scope,operation_id),
  FOREIGN KEY(caller_scope,operation_id) REFERENCES crew_operation(caller_scope,operation_id),
  FOREIGN KEY(invitation_id,request_id) REFERENCES crew_invitation(id,request_id),
  CHECK((status='CONFIRMED')=(confirmation IS NOT NULL)),
  CHECK((lease_token IS NULL)=(lease_expires_at IS NULL))
);
CREATE UNIQUE INDEX crew_assignment_confirmation_identity ON crew_assignment_operation((confirmation->>'assignmentId'))
  WHERE status='CONFIRMED';
CREATE TABLE crew_assignment_history (
  caller_scope text NOT NULL, operation_id uuid NOT NULL, revision integer NOT NULL,
  action text NOT NULL, status text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(caller_scope,operation_id,revision),
  FOREIGN KEY(caller_scope,operation_id) REFERENCES crew_assignment_operation(caller_scope,operation_id)
);
CREATE TRIGGER crew_assignment_history_immutable BEFORE UPDATE OR DELETE ON crew_assignment_history
  FOR EACH ROW EXECUTE FUNCTION crew_preserve_history();
CREATE FUNCTION crew_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR
    (NEW.caller_scope,NEW.operation_id,NEW.invitation_id,NEW.request_id,NEW.work)
    IS DISTINCT FROM (OLD.caller_scope,OLD.operation_id,OLD.invitation_id,OLD.request_id,OLD.work)
    OR OLD.status IN ('CONFIRMED','REJECTED')
    OR (OLD.attempted AND NOT NEW.attempted)
    OR NEW.revision<>OLD.revision+1 THEN
    RAISE EXCEPTION 'Invalid assignment coordination transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER crew_assignment_identity_immutable BEFORE UPDATE OR DELETE ON crew_assignment_operation
  FOR EACH ROW EXECUTE FUNCTION crew_assignment_guard();
