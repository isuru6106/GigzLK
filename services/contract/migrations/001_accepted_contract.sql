CREATE TABLE accepted_contract (
    id uuid PRIMARY KEY,
    assignment_id uuid NOT NULL UNIQUE,
    source_offer_id uuid NOT NULL UNIQUE,
    publisher_id uuid NOT NULL,
    worker_id uuid NOT NULL,
    payload jsonb NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (publisher_id <> worker_id)
);

CREATE FUNCTION preserve_accepted_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Accepted contract versions are immutable';
END;
$$;
CREATE TRIGGER accepted_contract_immutable BEFORE UPDATE OR DELETE ON accepted_contract
FOR EACH ROW EXECUTE FUNCTION preserve_accepted_contract();
