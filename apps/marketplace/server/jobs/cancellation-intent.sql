-- Apply only as migration owner in a NEW explicitly owned test database.
-- Listing resource identity is not an Auth admission/grant identity.
CREATE TABLE bff_listing_cancel_control(id integer PRIMARY KEY CHECK(id=1), max_records integer NOT NULL CHECK(max_records BETWEEN 1 AND 1000000));
CREATE TABLE bff_listing_cancel_intent (
  operation_id text PRIMARY KEY CHECK(operation_id ~ '^[a-f0-9]{64}$'),
  command jsonb NOT NULL CHECK(jsonb_typeof(command)='object' AND octet_length(command::text)<=2048),
  complete boolean NOT NULL DEFAULT false,
  CHECK(command->>'operationId'=operation_id),
  CHECK(command ?& ARRAY['operationId','publisherId','jobId','expectedRevision','sessionId','contextId','epoch','fence']
    AND command - ARRAY['operationId','publisherId','jobId','expectedRevision','sessionId','contextId','epoch','fence']='{}'::jsonb)
);
CREATE FUNCTION bff_listing_cancel_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE max_rows integer;
BEGIN
  SELECT max_records INTO max_rows FROM bff_listing_cancel_control WHERE id=1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Listing custody unavailable'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.complete OR (SELECT count(*) FROM bff_listing_cancel_intent)>=max_rows THEN RAISE EXCEPTION 'Listing custody full'; END IF;
  ELSIF NEW.operation_id IS DISTINCT FROM OLD.operation_id OR NEW.command IS DISTINCT FROM OLD.command OR (OLD.complete AND NOT NEW.complete) THEN
    RAISE EXCEPTION 'Original listing intent must be retained';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bff_listing_cancel_guard BEFORE INSERT OR UPDATE ON bff_listing_cancel_intent FOR EACH ROW EXECUTE FUNCTION bff_listing_cancel_guard();
CREATE FUNCTION bff_listing_cancel_retain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Listing intent must be retained'; END $$;
CREATE TRIGGER bff_listing_cancel_retain BEFORE DELETE OR TRUNCATE ON bff_listing_cancel_intent FOR EACH STATEMENT EXECUTE FUNCTION bff_listing_cancel_retain();
