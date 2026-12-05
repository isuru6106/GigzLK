ALTER TABLE marketplace_job
    ADD COLUMN state text NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'CLOSED')),
    ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    ADD COLUMN original_title text,
    ADD COLUMN original_description text,
    ADD COLUMN original_budget_minor integer;
UPDATE marketplace_job SET original_title = title,
    original_description = description, original_budget_minor = budget_minor;
ALTER TABLE marketplace_job
    ALTER COLUMN original_title SET NOT NULL,
    ALTER COLUMN original_description SET NOT NULL,
    ALTER COLUMN original_budget_minor SET NOT NULL;
ALTER TABLE marketplace_application ADD COLUMN job_revision integer NOT NULL DEFAULT 1
    CHECK (job_revision > 0);
CREATE INDEX marketplace_open_job_listing ON marketplace_job (id) WHERE state = 'OPEN';
