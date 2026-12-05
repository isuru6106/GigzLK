-- An isolated attendance record per schedule and verified worker.
CREATE TABLE schedule_attendance (
    schedule_id uuid NOT NULL REFERENCES work_schedule (id) ON DELETE RESTRICT,
    worker_identity varchar(1024) COLLATE "C" NOT NULL
        CHECK (octet_length(worker_identity) BETWEEN 1 AND 1024),
    checked_in_at timestamptz NOT NULL,
    checked_out_at timestamptz,
    PRIMARY KEY (schedule_id, worker_identity),
    CONSTRAINT schedule_attendance_checkout_order
        CHECK (checked_out_at IS NULL OR checked_out_at >= checked_in_at)
);