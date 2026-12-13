CREATE TABLE contract_http_control (id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false, retained_limit integer CHECK(retained_limit>0));
INSERT INTO contract_http_control(id) VALUES(true);
CREATE TABLE contract_handoff_request (
 caller_issuer varchar(255) NOT NULL,
 caller_subject varchar(255) NOT NULL,
 caller_audience varchar(255) NOT NULL,
 request_key uuid NOT NULL,
 action text NOT NULL CHECK(action='ACCEPTED_OFFER_HANDOFF'),
 binding jsonb NOT NULL,
 snapshot jsonb NOT NULL,
 created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(caller_issuer,request_key)
);
CREATE FUNCTION preserve_contract_http_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Contract HTTP operation bindings are retained and immutable'; END; $$;
CREATE TRIGGER contract_http_request_immutable BEFORE UPDATE OR DELETE ON contract_handoff_request FOR EACH ROW EXECUTE FUNCTION preserve_contract_http_request();
CREATE TRIGGER contract_http_request_no_truncate BEFORE TRUNCATE ON contract_handoff_request FOR EACH STATEMENT EXECUTE FUNCTION preserve_contract_http_request();
