-- Explicit, migration-owner reviewed application only. Not loaded by startup.
-- Runtime needs SELECT, INSERT and UPDATE(delegation_id,delegation_version).
-- No DELETE, ownership, grant options or runtime provisioning is authorized.
CREATE TABLE bff_learning_invocation (
 invocation_id text PRIMARY KEY CHECK(invocation_id ~ '^[0-9a-f]{32}$'),
 operation_id uuid NOT NULL REFERENCES bff_local_operation(operation_id) ON DELETE RESTRICT,
 ticket jsonb NOT NULL CHECK(jsonb_typeof(ticket)='object' AND octet_length(ticket::text)<=8192),
 delegation_id text, delegation_version integer CHECK(delegation_version>0),
 created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 CHECK(ticket->>'invocationId'=invocation_id AND ticket->'binding'->>'operationId'=operation_id::text),
 CHECK((delegation_id IS NULL)=(delegation_version IS NULL))
);
