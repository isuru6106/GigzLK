-- Isolated rescheduling-request deduplication.
-- Caller scope must derive from independently verified identities.
-- Cancellation and its saved result must commit atomically.

CREATE TABLE schedule_rescheduling_request (
    caller_id varchar(100) NOT NULL,
    request_id uuid NOT NULL,
    schedule_id uuid NOT NULL,
    expected_version bigint NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    time_zone varchar(100) NOT NULL,
    result_version bigint NOT NULL,
    created_at timestamptz NOT NULL,

    CONSTRAINT schedule_rescheduling_request_pk
        PRIMARY KEY (caller_id, request_id),

    CONSTRAINT schedule_rescheduling_request_schedule_fk
        FOREIGN KEY (schedule_id)
        REFERENCES work_schedule (id)
        ON DELETE RESTRICT,

    CONSTRAINT schedule_rescheduling_request_caller_valid
        CHECK (
            char_length(btrim(caller_id)) > 0
            AND caller_id = btrim(caller_id)
        ),

    CONSTRAINT schedule_rescheduling_request_expected_version_valid
        CHECK (
            expected_version >= 0
            AND expected_version < 9223372036854775807
        ),

    CONSTRAINT schedule_rescheduling_request_interval_valid
        CHECK (ends_at > starts_at AND time_zone <> '' AND time_zone = btrim(time_zone)),

    CONSTRAINT schedule_rescheduling_request_result_version_valid
        CHECK (
            result_version >= expected_version
            AND result_version - expected_version <= 1
        )
);

CREATE INDEX schedule_rescheduling_request_schedule_idx
    ON schedule_rescheduling_request (schedule_id);