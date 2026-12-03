-- Durable reminder candidates for the isolated Operations foundation.
CREATE TABLE schedule_reminder_candidate (
    schedule_id uuid NOT NULL REFERENCES work_schedule (id) ON DELETE RESTRICT,
    schedule_version bigint NOT NULL CHECK (schedule_version >= 0),
    lead_seconds integer NOT NULL CHECK (lead_seconds BETWEEN 1 AND 604800),
    due_at timestamptz NOT NULL,

    PRIMARY KEY (schedule_id, schedule_version, lead_seconds)
);

CREATE INDEX schedule_reminder_candidate_due_idx
    ON schedule_reminder_candidate (lead_seconds, due_at, schedule_id);