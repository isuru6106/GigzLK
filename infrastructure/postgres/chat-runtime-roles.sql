-- Explicit administrative provisioning, NOT an application migration or startup hook.
-- Run once, after Chat migrations 001..003, in gigzlk_chat, with provisioning authority.
-- NOLOGIN groups: credentials and LOGIN membership require a separate named operator.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'gigzlk_chat' THEN RAISE EXCEPTION 'Dedicated Chat database required'; END IF;
END $$;
CREATE ROLE gigzlk_chat_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE gigzlk_chat_relay NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE gigzlk_chat_moderator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
REVOKE CONNECT,TEMPORARY ON DATABASE gigzlk_chat FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE gigzlk_chat TO gigzlk_chat_runtime,gigzlk_chat_relay,gigzlk_chat_moderator;
GRANT USAGE ON SCHEMA public TO gigzlk_chat_runtime,gigzlk_chat_relay,gigzlk_chat_moderator;
GRANT SELECT ON public.chat_conversation,public.chat_message,public.chat_read_receipt,
 public.chat_message_deletion,public.chat_redaction_handoff TO gigzlk_chat_runtime;
GRANT INSERT ON public.chat_conversation,public.chat_message,public.chat_read_receipt TO gigzlk_chat_runtime;
GRANT UPDATE(sequence) ON public.chat_read_receipt TO gigzlk_chat_runtime;
GRANT USAGE ON SEQUENCE public.chat_message_sequence_seq TO gigzlk_chat_runtime;
-- PostgreSQL requires some UPDATE privilege for SELECT ... FOR UPDATE/SHARE.
-- Only the identity column is granted, with an owner-installed guard preventing changes.
GRANT UPDATE(id) ON public.chat_conversation TO gigzlk_chat_runtime,gigzlk_chat_moderator;
CREATE FUNCTION public.chat_runtime_conversation_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Conversation binding is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER chat_runtime_conversation_immutable BEFORE UPDATE ON public.chat_conversation
 FOR EACH ROW EXECUTE FUNCTION public.chat_runtime_conversation_immutable();
GRANT SELECT ON public.chat_conversation,public.chat_message,public.chat_message_deletion,
 public.chat_redaction_handoff TO gigzlk_chat_moderator;
-- Existing enqueue trigger is SECURITY INVOKER: the moderator needs its INSERT grant.
GRANT INSERT ON public.chat_message_deletion,public.chat_redaction_handoff TO gigzlk_chat_moderator;
GRANT SELECT ON public.chat_conversation,public.chat_message,public.chat_read_receipt,
 public.chat_message_deletion,public.chat_redaction_handoff TO gigzlk_chat_relay;
GRANT UPDATE(published_at) ON public.chat_redaction_handoff TO gigzlk_chat_relay;
-- No DELETE/TRUNCATE/DDL, broad UPDATE, role membership, future-table defaults or other DB grants.
COMMIT;
