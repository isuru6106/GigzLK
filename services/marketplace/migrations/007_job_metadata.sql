-- Additive, migration-owner applied. Existing publications and draft publications
-- remain unclassified: no free-text inference or fabricated historical backfill.
ALTER TABLE marketplace_job
  ADD COLUMN metadata_version text COLLATE "C",
  ADD COLUMN category text COLLATE "C",
  ADD COLUMN location text COLLATE "C",
  ADD COLUMN shift_type text COLLATE "C",
  ADD CONSTRAINT marketplace_job_metadata_v1 CHECK (
    (metadata_version IS NULL AND category IS NULL AND location IS NULL AND shift_type IS NULL)
    OR (metadata_version IS NOT NULL AND metadata_version='GIGZLK_JOB_FILTERS_V1'
      AND category IS NOT NULL AND location IS NOT NULL AND shift_type IS NOT NULL
      AND category IN ('EVENTS','HOSPITALITY','RETAIL','OFFICE_SUPPORT','DESIGN_CREATIVE','TECHNICAL_SERVICES')
      AND location IN ('LK-11','LK-12','LK-13','LK-21','LK-22','LK-23','LK-31','LK-32','LK-33','LK-41','LK-42','LK-43','LK-44','LK-45','LK-51','LK-52','LK-53','LK-61','LK-62','LK-71','LK-72','LK-81','LK-82','LK-91','LK-92')
      AND shift_type IN ('DAY','EVENING','NIGHT','FLEXIBLE'))
  );
CREATE INDEX marketplace_job_category_open ON marketplace_job(category,id)
  WHERE state='OPEN' AND metadata_version='GIGZLK_JOB_FILTERS_V1';
CREATE INDEX marketplace_job_location_open ON marketplace_job(location,id)
  WHERE state='OPEN' AND metadata_version='GIGZLK_JOB_FILTERS_V1';
CREATE INDEX marketplace_job_shift_open ON marketplace_job(shift_type,id)
  WHERE state='OPEN' AND metadata_version='GIGZLK_JOB_FILTERS_V1';
CREATE INDEX marketplace_job_metadata_open ON marketplace_job(category,location,shift_type,id)
  WHERE state='OPEN' AND metadata_version='GIGZLK_JOB_FILTERS_V1';

-- Readiness defaults remain denied. The publisher writer does not enable fields.
CREATE TABLE marketplace_job_metadata_control (
  id boolean PRIMARY KEY CHECK(id),
  catalogue_version text COLLATE "C" NOT NULL CHECK(catalogue_version='GIGZLK_JOB_FILTERS_V1'),
  category_ready boolean NOT NULL DEFAULT false,
  location_ready boolean NOT NULL DEFAULT false,
  shift_type_ready boolean NOT NULL DEFAULT false
);
INSERT INTO marketplace_job_metadata_control(id,catalogue_version)
  VALUES(true,'GIGZLK_JOB_FILTERS_V1');
REVOKE ALL ON marketplace_job_metadata_control FROM PUBLIC;
