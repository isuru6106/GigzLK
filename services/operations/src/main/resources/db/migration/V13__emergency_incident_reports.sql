-- Private self-reports, not independently verified emergencies or replacement authority.
CREATE TABLE emergency_incident_report (
  id uuid PRIMARY KEY, caller_scope varchar(2100) NOT NULL,
  request_id uuid NOT NULL, assignment_id uuid NOT NULL,
  description varchar(2000) NOT NULL CHECK (length(description)>0),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(caller_scope,request_id)
);
CREATE TABLE emergency_report_outbox (
  event_id uuid PRIMARY KEY, incident_id uuid NOT NULL UNIQUE REFERENCES emergency_incident_report(id),
  event_type text NOT NULL CHECK(event_type='emergency.report.received'),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION immutable_emergency_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Incident reporting history is immutable'; END; $$;
CREATE TRIGGER emergency_report_history BEFORE UPDATE OR DELETE OR TRUNCATE ON emergency_incident_report
  EXECUTE FUNCTION immutable_emergency_report();
CREATE TRIGGER emergency_report_event_history BEFORE UPDATE OR DELETE OR TRUNCATE ON emergency_report_outbox
  EXECUTE FUNCTION immutable_emergency_report();
