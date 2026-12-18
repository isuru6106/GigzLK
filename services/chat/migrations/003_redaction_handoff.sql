-- Delivery custody only: retained content and moderation evidence stay append-only.
CREATE TABLE chat_redaction_handoff (
 conversation_id uuid NOT NULL,
 sequence bigint NOT NULL,
 published_at timestamptz,
 PRIMARY KEY(conversation_id,sequence),
 FOREIGN KEY(conversation_id,sequence) REFERENCES chat_message_deletion(conversation_id,sequence)
);
CREATE INDEX chat_redaction_pending ON chat_redaction_handoff(conversation_id,sequence) WHERE published_at IS NULL;
CREATE FUNCTION chat_enqueue_redaction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO chat_redaction_handoff(conversation_id,sequence) VALUES(NEW.conversation_id,NEW.sequence);
 RETURN NEW;
END $$;
CREATE TRIGGER chat_enqueue_redaction AFTER INSERT ON chat_message_deletion FOR EACH ROW EXECUTE FUNCTION chat_enqueue_redaction();
-- Previously retained tombstones must also reach connected clients after upgrade.
INSERT INTO chat_redaction_handoff(conversation_id,sequence) SELECT conversation_id,sequence FROM chat_message_deletion;
CREATE FUNCTION chat_handoff_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Redaction custody cannot be deleted'; END IF;
 IF NEW.conversation_id<>OLD.conversation_id OR NEW.sequence<>OLD.sequence OR OLD.published_at IS NOT NULL OR NEW.published_at IS NULL
 THEN RAISE EXCEPTION 'Invalid redaction custody transition'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER chat_handoff_guard BEFORE UPDATE OR DELETE ON chat_redaction_handoff FOR EACH ROW EXECUTE FUNCTION chat_handoff_guard();
CREATE TRIGGER chat_handoff_retained BEFORE TRUNCATE ON chat_redaction_handoff EXECUTE FUNCTION chat_retained_guard();
