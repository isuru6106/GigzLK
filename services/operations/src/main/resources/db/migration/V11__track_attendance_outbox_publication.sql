-- Publication state for both existing and future attendance outbox events.
ALTER TABLE attendance_outbox
    ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN lease_token uuid,
    ADD COLUMN lease_expires_at timestamptz,
    ADD COLUMN published_at timestamptz,
    ADD CONSTRAINT attendance_outbox_lease_pair
        CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
    ADD CONSTRAINT attendance_outbox_published_lease
        CHECK (published_at IS NULL OR lease_token IS NULL);

CREATE INDEX attendance_outbox_unpublished_idx
    ON attendance_outbox (next_attempt_at, occurred_at, event_id)
    WHERE published_at IS NULL;