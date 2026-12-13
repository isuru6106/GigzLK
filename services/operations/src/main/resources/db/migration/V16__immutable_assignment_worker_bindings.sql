
-- Registered only after authoritative assignment resolution, never inferred for legacy rows.
CREATE TABLE schedule_assignment_worker_binding (
 assignment_id varchar(200) PRIMARY KEY,
 worker_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER assignment_worker_binding_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON schedule_assignment_worker_binding EXECUTE FUNCTION immutable_emergency_report();
