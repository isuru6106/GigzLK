-- One use per issuer-scoped proof, bound to an existing attendance record.
CREATE TABLE attendance_evidence_consumption (
    issuer varchar(100) COLLATE "C" NOT NULL
        CHECK (issuer ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
    proof_id uuid NOT NULL,
    schedule_id uuid NOT NULL,
    worker_identity varchar(1024) COLLATE "C" NOT NULL,
    schedule_version bigint NOT NULL CHECK (schedule_version >= 0),
    action varchar(9) NOT NULL CHECK (action IN ('CHECK_IN', 'CHECK_OUT')),
    payload_digest varchar(64) COLLATE "C" NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
    recorded_at timestamptz NOT NULL,

    PRIMARY KEY (issuer, proof_id),
    UNIQUE (schedule_id, worker_identity, action),
    FOREIGN KEY (schedule_id, worker_identity)
        REFERENCES schedule_attendance (schedule_id, worker_identity) ON DELETE RESTRICT
);