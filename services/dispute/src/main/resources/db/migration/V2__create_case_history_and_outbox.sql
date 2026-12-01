-- Isolated persistence foundation.
-- Only opening and starting review are supported at this milestone.
-- External references remain opaque text.
-- No active-case uniqueness rule is imposed pending domain agreement.

CREATE TABLE dispute.dispute_case (
    id uuid PRIMARY KEY,
    assignment_id text NOT NULL,
    opened_by_account_id text NOT NULL,
    reason_code text NOT NULL,
    description text NOT NULL,
    status text NOT NULL,
    version bigint NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,

    CONSTRAINT dispute_case_assignment_nonempty
        CHECK (length(btrim(assignment_id)) > 0),

    CONSTRAINT dispute_case_opener_nonempty
        CHECK (length(btrim(opened_by_account_id)) > 0),

    CONSTRAINT dispute_case_reason_nonempty
        CHECK (length(btrim(reason_code)) > 0),

    CONSTRAINT dispute_case_description_valid
        CHECK (
            length(btrim(description)) > 0
            AND char_length(description) <= 4000
        ),

    CONSTRAINT dispute_case_supported_status
        CHECK (status IN ('OPEN', 'UNDER_REVIEW')),

    CONSTRAINT dispute_case_positive_version
        CHECK (version > 0),

    CONSTRAINT dispute_case_timestamp_order
        CHECK (updated_at >= created_at)
);

CREATE TABLE dispute.dispute_history (
    id uuid PRIMARY KEY,
    dispute_id uuid NOT NULL,
    case_version bigint NOT NULL,
    action text NOT NULL,
    actor_account_id text NOT NULL,
    correlation_id uuid NOT NULL,
    event_id uuid NOT NULL,
    created_at timestamptz NOT NULL,

    CONSTRAINT dispute_history_case_fk
        FOREIGN KEY (dispute_id)
        REFERENCES dispute.dispute_case (id),

    CONSTRAINT dispute_history_case_version_unique
        UNIQUE (dispute_id, case_version),

    CONSTRAINT dispute_history_event_unique
        UNIQUE (event_id),

    CONSTRAINT dispute_history_binding_unique
        UNIQUE (dispute_id, case_version, event_id),

    CONSTRAINT dispute_history_positive_version
        CHECK (case_version > 0),

    CONSTRAINT dispute_history_supported_action
        CHECK (action IN ('OPEN_CASE', 'START_REVIEW')),

    CONSTRAINT dispute_history_actor_nonempty
        CHECK (length(btrim(actor_account_id)) > 0)
);

CREATE TABLE dispute.dispute_outbox (
    event_id uuid PRIMARY KEY,
    aggregate_id uuid NOT NULL,
    aggregate_version bigint NOT NULL,
    event_type text NOT NULL,
    schema_version integer NOT NULL,
    correlation_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,

    CONSTRAINT dispute_outbox_case_version_unique
        UNIQUE (aggregate_id, aggregate_version),

    CONSTRAINT dispute_outbox_supported_event
        CHECK (
            event_type IN (
                'DISPUTE_OPENED',
                'DISPUTE_REVIEW_STARTED'
            )
        ),

    CONSTRAINT dispute_outbox_supported_schema
        CHECK (schema_version = 1),

    CONSTRAINT dispute_outbox_positive_version
        CHECK (aggregate_version > 0),

    CONSTRAINT dispute_outbox_history_binding_fk
        FOREIGN KEY (aggregate_id, aggregate_version, event_id)
        REFERENCES dispute.dispute_history (
            dispute_id, case_version, event_id
        )
        DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE dispute.dispute_history
    ADD CONSTRAINT dispute_history_outbox_fk
    FOREIGN KEY (event_id)
    REFERENCES dispute.dispute_outbox (event_id)
    DEFERRABLE INITIALLY DEFERRED;

-- The current case version must have a corresponding history record.
ALTER TABLE dispute.dispute_case
    ADD CONSTRAINT dispute_case_current_history_fk
    FOREIGN KEY (id, version)
    REFERENCES dispute.dispute_history (dispute_id, case_version)
    DEFERRABLE INITIALLY DEFERRED;

GRANT SELECT, INSERT ON dispute.dispute_case TO dispute_runtime;

GRANT UPDATE (status, version, updated_at)
    ON dispute.dispute_case TO dispute_runtime;

GRANT SELECT, INSERT ON dispute.dispute_history TO dispute_runtime;
GRANT SELECT, INSERT ON dispute.dispute_outbox TO dispute_runtime;

COMMENT ON TABLE dispute.dispute_case IS
    'Internal case persistence; eligibility and authorization are enforced separately.';

COMMENT ON TABLE dispute.dispute_history IS
    'Append-only through runtime grants; one history record per case version.';

COMMENT ON TABLE dispute.dispute_outbox IS
    'Minimal durable event facts; publication and notification delivery are not implemented.';