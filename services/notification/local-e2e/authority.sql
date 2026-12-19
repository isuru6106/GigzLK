-- LOCAL ONLY: explicit owner migration in the dedicated mailpit_<32hex> schema.
-- No seed grants, keys, accepting rows, role changes or SECURITY DEFINER helpers.
CREATE TABLE notification_local_control (
 id integer PRIMARY KEY CHECK(id=1), enabled boolean NOT NULL DEFAULT false,
 epoch uuid NOT NULL, max_replays integer NOT NULL CHECK(max_replays BETWEEN 1 AND 100000)
);
CREATE TABLE notification_local_producer (
 issuer text PRIMARY KEY, subject text NOT NULL, audience text NOT NULL,
 caller_id varchar(100) NOT NULL UNIQUE, kid varchar(64) NOT NULL,
 public_key text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE TABLE notification_local_grant (
 issuer text NOT NULL REFERENCES notification_local_producer(issuer),
 operation text NOT NULL CHECK(operation IN('SUBMIT_VERIFICATION','SUBMIT_PASSWORD_RESET','READ_NOTIFICATION','CANCEL_NOTIFICATION')),
 revision integer NOT NULL CHECK(revision>0), expires_at timestamptz NOT NULL, revoked_at timestamptz,
 PRIMARY KEY(issuer,operation)
);
CREATE TABLE notification_local_replay (
 issuer text NOT NULL, jti varchar(32) NOT NULL CHECK(jti ~ '^[0-9a-f]{32}$'), expires_at timestamptz NOT NULL,
 PRIMARY KEY(issuer,jti)
);
-- A SEPARATE authorizer LOGIN needs only SELECT on these four tables and INSERT
-- on notification_local_replay. API/worker LOGIN grants from #352 stay unchanged.
-- Provision/revoke with an independent owner/revoker. Runtime never creates producer/grant/control rows.
