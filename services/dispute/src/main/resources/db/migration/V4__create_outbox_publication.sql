-- Internal publication bookkeeping.
-- This migration does not enable a publisher or live Kafka delivery.
--
-- An outbox event without a publication row remains pending.
-- The publication repository will initialize missing tracking rows.
-- Existing immutable event facts are not rewritten.

CREATE TABLE dispute.dispute_outbox_publication (
    event_id uuid PRIMARY KEY,
    status text NOT NULL DEFAULT 'PENDING',
    attempt_count bigint NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lease_token uuid,
    lease_expires_at timestamptz,
    published_at timestamptz,

    CONSTRAINT dispute_outbox_publication_event_fk
        FOREIGN KEY (event_id)
        REFERENCES dispute.dispute_outbox (event_id)
        ON DELETE CASCADE,

    CONSTRAINT dispute_outbox_publication_supported_status
        CHECK (
            status IN ('PENDING', 'IN_FLIGHT', 'PUBLISHED')
        ),

    CONSTRAINT dispute_outbox_publication_attempt_count
        CHECK (attempt_count >= 0),

    CONSTRAINT dispute_outbox_publication_state_consistency
        CHECK (
            (
                status = 'PENDING'
                AND lease_token IS NULL
                AND lease_expires_at IS NULL
                AND published_at IS NULL
            )
            OR
            (
                status = 'IN_FLIGHT'
                AND attempt_count > 0
                AND lease_token IS NOT NULL
                AND lease_expires_at IS NOT NULL
                AND published_at IS NULL
            )
            OR
            (
                status = 'PUBLISHED'
                AND attempt_count > 0
                AND lease_token IS NULL
                AND lease_expires_at IS NULL
                AND published_at IS NOT NULL
            )
        )
);

CREATE INDEX dispute_outbox_publication_pending_idx
    ON dispute.dispute_outbox_publication (
        next_attempt_at,
        event_id
    )
    WHERE status = 'PENDING';

CREATE INDEX dispute_outbox_publication_expired_lease_idx
    ON dispute.dispute_outbox_publication (
        lease_expires_at,
        event_id
    )
    WHERE status = 'IN_FLIGHT';

GRANT SELECT, INSERT
    ON dispute.dispute_outbox_publication
    TO dispute_runtime;

GRANT UPDATE (
    status,
    attempt_count,
    next_attempt_at,
    lease_token,
    lease_expires_at,
    published_at
)
    ON dispute.dispute_outbox_publication
    TO dispute_runtime;

COMMENT ON TABLE dispute.dispute_outbox_publication IS
    'Internal outbox publication tracking; no live delivery is enabled.';

COMMENT ON COLUMN dispute.dispute_outbox_publication.lease_token IS
    'Per-claim fencing token; completion must match the current unexpired lease.';

COMMENT ON COLUMN dispute.dispute_outbox_publication.published_at IS
    'Recorded broker acknowledgement; not notification or financial delivery.';