-- TEST FIXTURE ONLY. Independent owner applies in the fresh owned cluster,
-- gigzlk_bff_local / bff_phase3, after reviewed #355 DDL and #352/#356 roles.
-- No grants, credentials or accepting records. Application startup never runs it.
CREATE TABLE startup_fixture (
  nonce text PRIMARY KEY CHECK (nonce ~ '^[a-f0-9]{16}$'),
  worker_id uuid NOT NULL,
  publisher_id uuid NOT NULL,
  session_id uuid NOT NULL,
  assignment_id uuid NOT NULL,
  service_id text NOT NULL,
  revoked boolean NOT NULL DEFAULT false
);
