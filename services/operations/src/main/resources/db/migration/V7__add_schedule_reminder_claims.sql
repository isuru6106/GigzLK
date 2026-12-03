-- Lease state for durable Operations reminder processing.
ALTER TABLE schedule_reminder_candidate
    ADD COLUMN claim_token uuid,
    ADD COLUMN claim_expires_at timestamptz,
    ADD COLUMN completed_at timestamptz,
    ADD CONSTRAINT schedule_reminder_candidate_lease_pair_check
        CHECK ((claim_token IS NULL) = (claim_expires_at IS NULL)),
    ADD CONSTRAINT schedule_reminder_candidate_completed_check
        CHECK (completed_at IS NULL OR claim_token IS NULL);