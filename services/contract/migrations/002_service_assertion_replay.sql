CREATE TABLE contract_service_assertion_replay (
    issuer varchar(255) NOT NULL,
    jti char(32) NOT NULL CHECK (jti ~ '^[0-9a-f]{32}$'),
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (issuer, jti)
);

CREATE INDEX contract_service_assertion_replay_expiry ON contract_service_assertion_replay(expires_at);
