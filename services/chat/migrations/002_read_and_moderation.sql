CREATE TABLE chat_read_receipt (
 conversation_id uuid NOT NULL REFERENCES chat_conversation(id) ON DELETE RESTRICT,
 account_id varchar(200) COLLATE "C" NOT NULL,
 sequence bigint NOT NULL,
 PRIMARY KEY(conversation_id,account_id),
 FOREIGN KEY(conversation_id,sequence) REFERENCES chat_message(conversation_id,sequence)
);
CREATE TABLE chat_message_deletion (
 conversation_id uuid NOT NULL,
 sequence bigint NOT NULL,
 service_id varchar(200) COLLATE "C" NOT NULL,
 actor_id varchar(200) COLLATE "C" NOT NULL,
 request_id uuid NOT NULL,
 reason varchar(64) NOT NULL CHECK(reason ~ '^[A-Z][A-Z0-9_]{0,63}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(conversation_id,sequence),
 UNIQUE(service_id,actor_id,request_id),
 FOREIGN KEY(conversation_id,sequence) REFERENCES chat_message(conversation_id,sequence)
);
CREATE FUNCTION chat_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM chat_conversation c WHERE c.id=NEW.conversation_id
   AND NEW.account_id IN(c.worker_id,c.publisher_id)) THEN RAISE EXCEPTION 'Invalid receipt participant'; END IF;
 IF TG_OP='UPDATE' AND (NEW.conversation_id<>OLD.conversation_id OR NEW.account_id<>OLD.account_id OR NEW.sequence<OLD.sequence)
 THEN RAISE EXCEPTION 'Receipt cannot regress or change owner'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER chat_receipt_guard BEFORE INSERT OR UPDATE ON chat_read_receipt FOR EACH ROW EXECUTE FUNCTION chat_receipt_guard();
CREATE FUNCTION chat_retained_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Chat evidence is append-only'; END $$;
CREATE TRIGGER chat_message_retained BEFORE UPDATE OR DELETE OR TRUNCATE ON chat_message EXECUTE FUNCTION chat_retained_guard();
CREATE TRIGGER chat_moderation_retained BEFORE UPDATE OR DELETE OR TRUNCATE ON chat_message_deletion EXECUTE FUNCTION chat_retained_guard();
CREATE TRIGGER chat_receipt_retained BEFORE DELETE OR TRUNCATE ON chat_read_receipt EXECUTE FUNCTION chat_retained_guard();
