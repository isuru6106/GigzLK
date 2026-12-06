CREATE TYPE "InboxState" AS ENUM ('ACCEPTED', 'CONFLICT');
CREATE TYPE "InboxWorkState" AS ENUM ('HELD', 'QUARANTINED');
CREATE TABLE "NotificationInbox" (
    "producer" VARCHAR(200) NOT NULL,
    "eventId" UUID NOT NULL,
    "fingerprintVersion" INTEGER NOT NULL DEFAULT 1,
    "fingerprint" VARCHAR(64) NOT NULL,
    "descriptor" JSONB NOT NULL,
    "state" "InboxState" NOT NULL DEFAULT 'ACCEPTED',
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("producer", "eventId"),
    CHECK ("fingerprintVersion" = 1 AND "fingerprint" ~ '^[0-9a-f]{64}$')
);
CREATE TABLE "NotificationInboxWork" (
    "producer" VARCHAR(200) NOT NULL,
    "eventId" UUID NOT NULL,
    "state" "InboxWorkState" NOT NULL DEFAULT 'HELD',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("producer", "eventId"),
    FOREIGN KEY ("producer", "eventId") REFERENCES "NotificationInbox"("producer", "eventId")
        ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "NotificationInboxConflict" (
    "producer" VARCHAR(200) NOT NULL,
    "eventId" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
    "observedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("producer", "eventId", "fingerprint"),
    FOREIGN KEY ("producer", "eventId") REFERENCES "NotificationInbox"("producer", "eventId")
        ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE FUNCTION protect_notification_inbox_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Notification inbox history is retained';
    END IF;
    IF TG_TABLE_NAME = 'NotificationInboxConflict' THEN
        RAISE EXCEPTION 'Notification conflict evidence is immutable';
    END IF;
    IF (to_jsonb(NEW) - 'state') IS DISTINCT FROM (to_jsonb(OLD) - 'state') THEN
        RAISE EXCEPTION 'Notification inbox identity and facts are immutable';
    END IF;
    IF TG_TABLE_NAME = 'NotificationInbox' AND OLD.state::text = 'CONFLICT' AND NEW.state::text <> 'CONFLICT' THEN
        RAISE EXCEPTION 'Notification conflict cannot be silently cleared';
    END IF;
    IF TG_TABLE_NAME = 'NotificationInboxWork' AND OLD.state::text = 'QUARANTINED' AND NEW.state::text <> 'QUARANTINED' THEN
        RAISE EXCEPTION 'Notification work quarantine cannot be silently cleared';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER inbox_history BEFORE UPDATE OR DELETE ON "NotificationInbox"
    FOR EACH ROW EXECUTE FUNCTION protect_notification_inbox_history();
CREATE TRIGGER inbox_work_history BEFORE UPDATE OR DELETE ON "NotificationInboxWork"
    FOR EACH ROW EXECUTE FUNCTION protect_notification_inbox_history();
CREATE TRIGGER inbox_conflict_history BEFORE UPDATE OR DELETE ON "NotificationInboxConflict"
    FOR EACH ROW EXECUTE FUNCTION protect_notification_inbox_history();
CREATE TRIGGER inbox_no_truncate BEFORE TRUNCATE ON "NotificationInbox"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_notification_inbox_history();
CREATE TRIGGER inbox_work_no_truncate BEFORE TRUNCATE ON "NotificationInboxWork"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_notification_inbox_history();
CREATE TRIGGER inbox_conflict_no_truncate BEFORE TRUNCATE ON "NotificationInboxConflict"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_notification_inbox_history();
