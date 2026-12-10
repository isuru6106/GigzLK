-- Candidate fixture/owner-applied artifact; not a normal Marketplace migration.
CREATE TABLE marketplace_listing_close_receipt (
 ticket_id uuid PRIMARY KEY, operation_key text NOT NULL CHECK(operation_key ~ '^[a-f0-9]{64}$'),
 scope_hash text NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'), evidence_id varchar(255) NOT NULL
);
REVOKE ALL ON marketplace_listing_close_receipt FROM PUBLIC;
