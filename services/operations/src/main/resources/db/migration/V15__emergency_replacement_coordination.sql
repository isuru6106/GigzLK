
CREATE TABLE replacement_workflow (
 id uuid PRIMARY KEY, incident_id uuid NOT NULL UNIQUE, original_assignment_id uuid NOT NULL,
 schedule_id uuid NOT NULL REFERENCES work_schedule(id), original_worker_id uuid NOT NULL,
 evidence_id uuid NOT NULL, evidence_revision bigint NOT NULL CHECK(evidence_revision>0),
 reason text NOT NULL CHECK(reason IN ('LATE','NO_SHOW','EMERGENCY')),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 state text NOT NULL CHECK(state IN ('OPEN','HANDOFF_PENDING','HANDOFF_UNCERTAIN','CONFIRMED','REJECTED')),
 selected_offer_id uuid, replacement_assignment_id uuid UNIQUE, contract_revision bigint,
 handoff_operation_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((state='CONFIRMED')=(replacement_assignment_id IS NOT NULL AND contract_revision IS NOT NULL)),
 CHECK(contract_revision IS NULL OR contract_revision>0)
);
CREATE UNIQUE INDEX replacement_one_active_assignment ON replacement_workflow(original_assignment_id) WHERE state IN ('OPEN','HANDOFF_PENDING','HANDOFF_UNCERTAIN');
CREATE TABLE replacement_offer (
 id uuid PRIMARY KEY, workflow_id uuid NOT NULL REFERENCES replacement_workflow(id), candidate_id uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN ('PREPARED','DISPATCH_UNCERTAIN','OFFERED','EXPIRED','REJECTED','ACCEPTED','CLOSED')),
 application_offer_id uuid UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(state NOT IN ('OFFERED','ACCEPTED') OR application_offer_id IS NOT NULL)
);
CREATE UNIQUE INDEX replacement_one_live_candidate ON replacement_offer(workflow_id,candidate_id) WHERE state IN ('PREPARED','DISPATCH_UNCERTAIN','OFFERED');
CREATE UNIQUE INDEX replacement_one_accepted_offer ON replacement_offer(workflow_id) WHERE state='ACCEPTED';
ALTER TABLE replacement_workflow ADD CONSTRAINT replacement_selected_offer_fk FOREIGN KEY(selected_offer_id) REFERENCES replacement_offer(id);
CREATE TABLE replacement_operation (
 caller_scope varchar(2100) NOT NULL, request_id uuid NOT NULL, binding text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(caller_scope,request_id)
);
CREATE TABLE replacement_outbox (
 id uuid PRIMARY KEY, workflow_id uuid NOT NULL REFERENCES replacement_workflow(id),
 event_type text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER replacement_operation_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON replacement_operation EXECUTE FUNCTION immutable_emergency_report();
CREATE TRIGGER replacement_outbox_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON replacement_outbox EXECUTE FUNCTION immutable_emergency_report();
CREATE FUNCTION protect_replacement_bindings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Replacement recovery history is durable'; END IF;
 IF TG_TABLE_NAME='replacement_workflow' THEN
  IF (NEW.id,NEW.incident_id,NEW.original_assignment_id,NEW.schedule_id,NEW.original_worker_id,NEW.evidence_id,NEW.evidence_revision,NEW.reason,NEW.starts_at,NEW.ends_at,NEW.handoff_operation_id) IS DISTINCT FROM (OLD.id,OLD.incident_id,OLD.original_assignment_id,OLD.schedule_id,OLD.original_worker_id,OLD.evidence_id,OLD.evidence_revision,OLD.reason,OLD.starts_at,OLD.ends_at,OLD.handoff_operation_id) OR (OLD.selected_offer_id IS NOT NULL AND NEW.selected_offer_id IS DISTINCT FROM OLD.selected_offer_id) OR OLD.state IN ('CONFIRMED','REJECTED') THEN RAISE EXCEPTION 'Replacement binding/terminal state immutable'; END IF;
 ELSE
  IF (NEW.id,NEW.workflow_id,NEW.candidate_id,NEW.expires_at) IS DISTINCT FROM (OLD.id,OLD.workflow_id,OLD.candidate_id,OLD.expires_at) OR (OLD.application_offer_id IS NOT NULL AND NEW.application_offer_id IS DISTINCT FROM OLD.application_offer_id) OR OLD.state IN ('ACCEPTED','EXPIRED','REJECTED','CLOSED') THEN RAISE EXCEPTION 'Offer binding/terminal state immutable'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER replacement_workflow_binding BEFORE UPDATE OR DELETE ON replacement_workflow FOR EACH ROW EXECUTE FUNCTION protect_replacement_bindings();
CREATE TRIGGER replacement_offer_binding BEFORE UPDATE OR DELETE ON replacement_offer FOR EACH ROW EXECUTE FUNCTION protect_replacement_bindings();
CREATE TRIGGER replacement_workflow_durable BEFORE TRUNCATE ON replacement_workflow EXECUTE FUNCTION immutable_emergency_report();
CREATE TRIGGER replacement_offer_durable BEFORE TRUNCATE ON replacement_offer EXECUTE FUNCTION immutable_emergency_report();
