CREATE TABLE marketplace_job (
    id uuid PRIMARY KEY,
    publisher_id uuid NOT NULL,
    request_id uuid NOT NULL,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 4000),
    budget_minor integer NOT NULL CHECK (budget_minor > 0),
    published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (publisher_id, request_id)
);

CREATE TABLE marketplace_application (
    id uuid PRIMARY KEY,
    job_id uuid NOT NULL REFERENCES marketplace_job(id) ON DELETE RESTRICT,
    applicant_id uuid NOT NULL,
    message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000),
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (job_id, applicant_id)
);
