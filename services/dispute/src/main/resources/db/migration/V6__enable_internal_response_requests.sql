ALTER TABLE dispute.dispute_case
    DROP CONSTRAINT dispute_case_supported_status,
    ADD CONSTRAINT dispute_case_supported_status
        CHECK (status IN ('OPEN', 'UNDER_REVIEW', 'AWAITING_RESPONSE'));

ALTER TABLE dispute.dispute_history
    DROP CONSTRAINT dispute_history_supported_action,
    ADD CONSTRAINT dispute_history_supported_action
        CHECK (action IN ('OPEN_CASE', 'START_REVIEW', 'REQUEST_RESPONSE'));

ALTER TABLE dispute.dispute_outbox
    DROP CONSTRAINT dispute_outbox_supported_event,
    ADD CONSTRAINT dispute_outbox_supported_event
        CHECK (event_type IN (
            'DISPUTE_OPENED', 'DISPUTE_REVIEW_STARTED',
            'DISPUTE_RESPONSE_REQUESTED'
        ));

ALTER TABLE dispute.dispute_idempotency
    DROP CONSTRAINT dispute_idempotency_supported_operation,
    ADD CONSTRAINT dispute_idempotency_supported_operation
        CHECK (operation IN ('OPEN_CASE', 'START_REVIEW', 'REQUEST_RESPONSE')),
    DROP CONSTRAINT dispute_idempotency_result_shape,
    ADD CONSTRAINT dispute_idempotency_result_shape
        CHECK (
            (operation = 'OPEN_CASE' AND result_status = 'OPEN'
                AND result_case_version = 1)
            OR (operation = 'START_REVIEW' AND result_status = 'UNDER_REVIEW'
                AND result_case_version >= 2)
            OR (operation = 'REQUEST_RESPONSE'
                AND result_status = 'AWAITING_RESPONSE'
                AND result_case_version >= 3)
        );

CREATE UNIQUE INDEX dispute_response_request_one_open
    ON dispute.dispute_response_request (dispute_id)
    WHERE status = 'OPEN';

GRANT SELECT, INSERT ON dispute.dispute_response_request TO dispute_runtime;

COMMENT ON TABLE dispute.dispute_response_request IS
    'Internal requests; one open request per case. Recipient authority is checked at the application boundary.';
