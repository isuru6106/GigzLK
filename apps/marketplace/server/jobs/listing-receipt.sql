-- Reviewed migration/provisioning only; never executed by runtime. No grants here.
-- One immutable completion receipt per admitted ticket, atomic with intent UPDATE.
-- FK bounds operation ownership; retained ticket capacity/retention belongs to
-- the listing journal owner. Never delete receipts while tickets are unresolved.
CREATE TABLE bff_listing_cancel_receipt (
  ticket_id uuid PRIMARY KEY,
  operation_key text NOT NULL REFERENCES bff_listing_cancel_intent(operation_id),
  scope_hash text NOT NULL CHECK (scope_hash ~ '^[0-9a-f]{64}$'),
  evidence_id text NOT NULL CHECK (length(evidence_id) BETWEEN 1 AND 255)
);
