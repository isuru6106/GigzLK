-- Isolated scheduling persistence foundation.
-- External assignment references do not establish authorization.

CREATE TABLE work_schedule (
    id uuid PRIMARY KEY,
    assignment_id varchar(200) NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    time_zone varchar(100) NOT NULL,
    status varchar(20) NOT NULL,
    version bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,

    CONSTRAINT work_schedule_assignment_valid
        CHECK (
            char_length(btrim(assignment_id)) > 0
            AND assignment_id = btrim(assignment_id)
        ),

    CONSTRAINT work_schedule_interval_valid
        CHECK (ends_at > starts_at),

    CONSTRAINT work_schedule_time_zone_nonempty
        CHECK (
            char_length(btrim(time_zone)) > 0
            AND time_zone = btrim(time_zone)
        ),

    CONSTRAINT work_schedule_status_valid
        CHECK (status IN ('SCHEDULED', 'CANCELLED')),

    CONSTRAINT work_schedule_version_valid
        CHECK (version >= 0),

    CONSTRAINT work_schedule_timestamps_valid
        CHECK (updated_at >= created_at)
);

CREATE INDEX work_schedule_assignment_start_idx
    ON work_schedule (assignment_id, starts_at);