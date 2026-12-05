-- Private response storage. Runtime access and response operations are deferred.
CREATE TABLE dispute.dispute_response_request (
    id uuid PRIMARY KEY,
    dispute_id uuid NOT NULL REFERENCES dispute.dispute_case (id),
    requested_account_id text NOT NULL,
    requested_by_account_id text NOT NULL,
    status text NOT NULL DEFAULT 'OPEN',
    requested_at timestamptz NOT NULL,
    answered_at timestamptz,

    CONSTRAINT dispute_response_request_case_id_unique
        UNIQUE (dispute_id, id),
    CONSTRAINT dispute_response_request_accounts_nonempty
        CHECK (
            length(btrim(requested_account_id)) > 0
            AND length(btrim(requested_by_account_id)) > 0
        ),
    CONSTRAINT dispute_response_request_state_consistent
        CHECK (
            (
                status IN ('OPEN', 'CANCELLED')
                AND answered_at IS NULL
            )
            OR (
                status = 'ANSWERED'
                AND answered_at IS NOT NULL
                AND answered_at >= requested_at
            )
        )
);

CREATE TABLE dispute.dispute_response (
    id uuid PRIMARY KEY,
    dispute_id uuid NOT NULL REFERENCES dispute.dispute_case (id),
    response_request_id uuid,
    author_account_id text NOT NULL,
    text text NOT NULL,
    created_at timestamptz NOT NULL,

    CONSTRAINT dispute_response_request_same_case_fk
        FOREIGN KEY (dispute_id, response_request_id)
        REFERENCES dispute.dispute_response_request (dispute_id, id),
    CONSTRAINT dispute_response_author_nonempty
        CHECK (length(btrim(author_account_id)) > 0),
    CONSTRAINT dispute_response_text_valid
        CHECK (char_length(text) <= 4000 AND text ~ '[^[:space:]]')
);

REVOKE ALL ON dispute.dispute_response_request, dispute.dispute_response
    FROM PUBLIC, dispute_runtime;

COMMENT ON TABLE dispute.dispute_response_request IS
    'Private response request storage. Runtime access and lifecycle rules are deferred.';

COMMENT ON TABLE dispute.dispute_response IS
    'Private participant responses. Runtime access and disclosure are deferred.';
