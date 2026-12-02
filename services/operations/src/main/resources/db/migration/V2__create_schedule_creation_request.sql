-- Internal creation-request deduplication.
-- Caller identity must come from trusted authentication before live use.
-- The request record and schedule must be committed atomically.

CREATE TABLE schedule_creation_request (
    caller_id varchar(100) NOT NULL,
    request_id uuid NOT NULL,
    request_fingerprint varchar(64) NOT NULL,
    schedule_id uuid NOT NULL,
    created_at timestamptz NOT NULL,

    CONSTRAINT schedule_creation_request_pk
        PRIMARY KEY (caller_id, request_id),

    CONSTRAINT schedule_creation_request_schedule_unique
        UNIQUE (schedule_id),

    CONSTRAINT schedule_creation_request_schedule_fk
        FOREIGN KEY (schedule_id)
        REFERENCES work_schedule (id)
        ON DELETE RESTRICT,

    CONSTRAINT schedule_creation_request_caller_valid
        CHECK (
            char_length(btrim(caller_id)) > 0
            AND caller_id = btrim(caller_id)
        ),

    CONSTRAINT schedule_creation_request_fingerprint_valid
        CHECK (request_fingerprint ~ '^[0-9a-f]{64}$')
);