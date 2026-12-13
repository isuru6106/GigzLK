
CREATE EXTENSION IF NOT EXISTS btree_gist;
-- Keep legacy rows unchanged. NOT VALID preserves them without fabricating identity;
-- all new inserts/updates must supply independently verified worker identity.
ALTER TABLE work_schedule ADD COLUMN worker_id uuid;
ALTER TABLE work_schedule ADD CONSTRAINT work_schedule_worker_required CHECK(worker_id IS NOT NULL) NOT VALID;
ALTER TABLE work_schedule DROP CONSTRAINT work_schedule_status_valid;
ALTER TABLE work_schedule ADD CONSTRAINT work_schedule_status_valid CHECK(status IN ('SCHEDULED','CANCELLED','RELEASED'));
CREATE TABLE worker_interval_claim (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('SCHEDULE','REPLACEMENT')),
 resource_id uuid NOT NULL,
 worker_id uuid NOT NULL,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 active boolean NOT NULL,
 UNIQUE(kind,resource_id),
 EXCLUDE USING gist (worker_id WITH =, tstzrange(starts_at,ends_at,'[)') WITH &&) WHERE(active)
);
CREATE FUNCTION coordinate_schedule_interval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.worker_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('worker-interval:'||OLD.worker_id::text,0)); END IF;
   DELETE FROM worker_interval_claim WHERE kind='SCHEDULE' AND resource_id=OLD.id;
   RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.assignment_id<>OLD.assignment_id OR (OLD.worker_id IS NOT NULL AND NEW.worker_id IS DISTINCT FROM OLD.worker_id)) THEN RAISE EXCEPTION 'Schedule identity/worker binding is immutable'; END IF;
 IF NEW.ends_at<=NEW.starts_at THEN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='work_schedule_interval_valid'; END IF;
 IF NEW.worker_id IS NULL THEN RAISE EXCEPTION 'Verified worker binding required'; END IF;
 IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM work_schedule WHERE worker_id IS NULL AND status='SCHEDULED') THEN RAISE EXCEPTION 'Legacy active worker bindings require authoritative verification'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('worker-interval:'||NEW.worker_id::text,0));
 INSERT INTO worker_interval_claim(id,kind,resource_id,worker_id,starts_at,ends_at,active)
 VALUES(NEW.id,'SCHEDULE',NEW.id,NEW.worker_id,NEW.starts_at,NEW.ends_at,NEW.status='SCHEDULED')
 ON CONFLICT(kind,resource_id) DO UPDATE SET starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,active=EXCLUDED.active;
 RETURN NEW;
END; $$;
CREATE TRIGGER work_schedule_worker_interval BEFORE INSERT OR UPDATE OR DELETE ON work_schedule FOR EACH ROW EXECUTE FUNCTION coordinate_schedule_interval();
