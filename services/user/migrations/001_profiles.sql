CREATE TABLE user_profile (
    account_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('PUBLISHER', 'WORKER')),
    display_name varchar(100) NOT NULL CHECK (char_length(btrim(display_name)) > 0),
    biography varchar(2000) NOT NULL,
    state text NOT NULL CHECK (state IN ('ACTIVE', 'WITHDRAWN')),
    discoverable boolean NOT NULL DEFAULT false,
    revision integer NOT NULL CHECK (revision > 0),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (account_id, kind),
    CHECK (state = 'ACTIVE' OR discoverable = false)
);
