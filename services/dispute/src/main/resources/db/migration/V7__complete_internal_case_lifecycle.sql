ALTER TABLE dispute.dispute_case
    DROP CONSTRAINT dispute_case_supported_status,
    ADD CONSTRAINT dispute_case_supported_status
        CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'AWAITING_RESPONSE',
                          'RESOLVED', 'WITHDRAWN', 'CLOSED'));

ALTER TABLE dispute.dispute_history
    ADD COLUMN rationale text,
    ADD CONSTRAINT dispute_history_rationale_bounded
        CHECK (rationale IS NULL OR
            (char_length(rationale) <= 2000 AND rationale ~ '[^[:space:]]')),
    DROP CONSTRAINT dispute_history_supported_action,
    ADD CONSTRAINT dispute_history_supported_action
        CHECK (action IN ('OPEN_CASE', 'START_REVIEW', 'REQUEST_RESPONSE',
                          'RESPOND', 'RESOLVE', 'WITHDRAW', 'CLOSE'));
GRANT INSERT (rationale) ON dispute.dispute_history TO dispute_runtime;

ALTER TABLE dispute.dispute_outbox
    DROP CONSTRAINT dispute_outbox_supported_event,
    ADD CONSTRAINT dispute_outbox_supported_event
        CHECK (event_type IN ('DISPUTE_OPENED', 'DISPUTE_REVIEW_STARTED',
            'DISPUTE_RESPONSE_REQUESTED', 'DISPUTE_RESPONSE_ADDED',
            'DISPUTE_RESOLVED', 'DISPUTE_WITHDRAWN', 'DISPUTE_CLOSED'));

ALTER TABLE dispute.dispute_idempotency
    DROP CONSTRAINT dispute_idempotency_supported_operation,
    ADD CONSTRAINT dispute_idempotency_supported_operation
        CHECK (operation IN ('OPEN_CASE', 'START_REVIEW', 'REQUEST_RESPONSE',
                              'RESPOND', 'RESOLVE', 'WITHDRAW', 'CLOSE')),
    DROP CONSTRAINT dispute_idempotency_result_shape,
    ADD CONSTRAINT dispute_idempotency_result_shape CHECK (
        (operation = 'OPEN_CASE' AND result_status = 'OPEN' AND result_case_version = 1)
        OR (operation = 'START_REVIEW' AND result_status = 'UNDER_REVIEW' AND result_case_version >= 2)
        OR (operation = 'REQUEST_RESPONSE' AND result_status = 'AWAITING_RESPONSE' AND result_case_version >= 3)
        OR (operation = 'RESPOND' AND result_status IN ('OPEN', 'UNDER_REVIEW') AND result_case_version >= 2)
        OR (operation = 'RESOLVE' AND result_status = 'RESOLVED' AND result_case_version >= 3)
        OR (operation = 'WITHDRAW' AND result_status = 'WITHDRAWN' AND result_case_version >= 2)
        OR (operation = 'CLOSE' AND result_status = 'CLOSED' AND result_case_version >= 3)
    );

GRANT SELECT, INSERT ON dispute.dispute_response TO dispute_runtime;
GRANT UPDATE (status, answered_at) ON dispute.dispute_response_request TO dispute_runtime;

CREATE TABLE dispute.dispute_decision (
    id uuid PRIMARY KEY,
    dispute_id uuid NOT NULL UNIQUE REFERENCES dispute.dispute_case(id),
    case_version bigint NOT NULL,
    event_id uuid NOT NULL,
    decided_by_account_id text NOT NULL CHECK (length(btrim(decided_by_account_id)) > 0),
    outcome_code text NOT NULL CHECK (char_length(outcome_code) BETWEEN 1 AND 100 AND outcome_code ~ '[^[:space:]]'),
    rationale text NOT NULL CHECK (char_length(rationale) <= 4000 AND rationale ~ '[^[:space:]]'),
    created_at timestamptz NOT NULL,
    CONSTRAINT dispute_decision_history_fk
        FOREIGN KEY (dispute_id, case_version, event_id)
        REFERENCES dispute.dispute_history(dispute_id, case_version, event_id)
        DEFERRABLE INITIALLY DEFERRED
);
GRANT SELECT, INSERT ON dispute.dispute_decision TO dispute_runtime;

CREATE INDEX dispute_case_assignment_page ON dispute.dispute_case(assignment_id, created_at, id);
