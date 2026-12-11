-- Additive owner-applied experiment artifact. Existing SQL/migrations are immutable.
-- SQL CHECK accepts UNKNOWN, so explicitly reject NULL terminal proof fields.
ALTER TABLE jnp_fence.tickets ADD CONSTRAINT jnp_terminal_evidence_required CHECK (
  state NOT IN ('COMMIT_CONFIRMED','ROLLBACK_CONFIRMED') OR
  (evidence_id IS NOT NULL AND length(evidence_id)>0 AND evidence_hash IS NOT NULL
    AND evidence_hash ~ '^[a-f0-9]{64}$')
);
