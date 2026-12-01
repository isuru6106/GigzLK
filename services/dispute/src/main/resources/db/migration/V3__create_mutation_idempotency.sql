-- Internal persistence foundation only.
-- Caller scopes must come from trusted application context.
-- UUID keys are an internal choice, not a finalized HTTP key contract.
-- No automatic expiry or deletion is enabled.

CREATE TABLE dispute.dispute_idempotency (
    id uuid PRIMARY KEY,
    caller_scope text NOT NULL,
    operation text NOT NULL,
    idempotency_key uuid NOT NULL,
    target_scope text NOT NULL,
    fingerprint_version integer NOT NULL,
    request_fingerprint text NOT NULL,

    result_case_id uuid NOT NULL,
    result_case_version bigint NOT NULL,
    result_status text NOT NULL,
    result_event_id uuid NOT NULL,

    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT dispute_idempotency_scoped_key_unique
        UNIQUE (caller_scope, operation, idempotency_key),

    CONSTRAINT dispute_idempotency_caller_nonempty
        CHECK (length(btrim(caller_scope)) > 0),

    CONSTRAINT dispute_idempotency_target_nonempty
        CHECK (length(btrim(target_scope)) > 0),

    CONSTRAINT dispute_idempotency_supported_operation
        CHECK (operation IN ('OPEN_CASE', 'START_REVIEW')),

    CONSTRAINT dispute_idempotency_fingerprint_version
        CHECK (fingerprint_version = 1),

    CONSTRAINT dispute_idempotency_fingerprint_format
        CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),

    CONSTRAINT dispute_idempotency_result_version
        CHECK (result_case_version > 0),

    CONSTRAINT dispute_idempotency_result_shape
        CHECK (
            (
                operation = 'OPEN_CASE'
                AND result_status = 'OPEN'
                AND result_case_version = 1
            )
            OR
            (
                operation = 'START_REVIEW'
                AND result_status = 'UNDER_REVIEW'
                AND result_case_version >= 2
            )
        ),

    CONSTRAINT dispute_idempotency_result_history_fk
        FOREIGN KEY (
            result_case_id,
            result_case_version,
            result_event_id
        )
        REFERENCES dispute.dispute_history (
            dispute_id,
            case_version,
            event_id
        )
        DEFERRABLE INITIALLY DEFERRED
);

GRANT SELECT, INSERT
    ON dispute.dispute_idempotency
    TO dispute_runtime;

COMMENT ON TABLE dispute.dispute_idempotency IS
    'Committed internal mutation results. Authorization is required before replay; retention policy remains pending.';