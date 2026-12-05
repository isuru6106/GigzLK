ALTER TABLE marketplace_application
    ADD COLUMN state text NOT NULL DEFAULT 'SUBMITTED'
        CHECK (state IN ('SUBMITTED', 'SHORTLISTED', 'REJECTED', 'WITHDRAWN')),
    ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
CREATE INDEX marketplace_application_owner_list ON marketplace_application(applicant_id, id);
CREATE INDEX marketplace_application_job_list ON marketplace_application(job_id, id);
