-- Durable local events for new attendance transitions.
CREATE TABLE attendance_outbox (
    event_id uuid PRIMARY KEY,
    schedule_id uuid NOT NULL,
    worker_identity varchar(1024) COLLATE "C" NOT NULL,
    action varchar(9) NOT NULL CHECK (action IN ('CHECK_IN', 'CHECK_OUT')),
    schedule_version bigint NOT NULL CHECK (schedule_version >= 0),
    occurred_at timestamptz NOT NULL,

    UNIQUE (schedule_id, worker_identity, action),
    FOREIGN KEY (schedule_id, worker_identity)
        REFERENCES schedule_attendance (schedule_id, worker_identity) ON DELETE RESTRICT
);