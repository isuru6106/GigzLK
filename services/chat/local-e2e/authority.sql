-- Explicit isolated owner migration. No account, cookie, assignment or grant seed.
CREATE TABLE chat_local_control (
 id integer PRIMARY KEY CHECK(id=1),enabled boolean NOT NULL DEFAULT false,epoch uuid NOT NULL
);
CREATE TABLE chat_local_session_grant (
 session_id uuid PRIMARY KEY,account_id uuid NOT NULL,service_id varchar(200) NOT NULL,
 revision integer NOT NULL CHECK(revision>0),expires_at timestamptz NOT NULL,revoked_at timestamptz
);
CREATE TABLE chat_local_assignment_grant (
 assignment_id varchar(200) NOT NULL,account_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN('OPEN','HISTORY','SEND')),
 worker_id uuid NOT NULL,publisher_id uuid NOT NULL,CHECK(worker_id<>publisher_id),
 contract_revision integer NOT NULL CHECK(contract_revision>0),revision integer NOT NULL CHECK(revision>0),
 expires_at timestamptz NOT NULL,revoked_at timestamptz,
 PRIMARY KEY(assignment_id,account_id,action),CHECK(account_id IN(worker_id,publisher_id))
);
-- A SEPARATE local_e2e_chat_authority LOGIN needs only SELECT on these tables.
-- Existing #352 chat_runtime/relay/moderator memberships and grants stay unchanged.
-- These rows are local authorization, not substitutes for live Auth/Contract facts.
