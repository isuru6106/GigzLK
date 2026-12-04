-- Isolated work submission and publisher approval records.
CREATE TABLE work_submission (
    id uuid PRIMARY KEY,
    assignment_id varchar(200) COLLATE "C" NOT NULL,
    worker_identity varchar(1024) COLLATE "C" NOT NULL,
    work_reference varchar(200) COLLATE "C" NOT NULL,
    submitted_at timestamptz NOT NULL,
    publisher_identity varchar(1024) COLLATE "C",
    approved_at timestamptz,

    UNIQUE (assignment_id, worker_identity),
    CHECK (btrim(assignment_id) <> '' AND btrim(work_reference) <> ''),
    CHECK (octet_length(worker_identity) BETWEEN 1 AND 1024),
    CHECK ((publisher_identity IS NULL) = (approved_at IS NULL)),
    CHECK (publisher_identity IS NULL OR
           (octet_length(publisher_identity) BETWEEN 1 AND 1024 AND publisher_identity <> worker_identity)),
    CHECK (approved_at IS NULL OR approved_at >= submitted_at)
);