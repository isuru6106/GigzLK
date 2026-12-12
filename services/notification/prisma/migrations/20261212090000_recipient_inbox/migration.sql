CREATE TABLE "RecipientInboxItem" (
 "id" uuid PRIMARY KEY,"eventId" uuid NOT NULL UNIQUE,"producerScope" varchar(200) NOT NULL,"recipientAccountId" uuid NOT NULL,
 "kind" varchar(100) NOT NULL CHECK("kind"~'^[A-Z][A-Z0-9_]{0,99}$'),"resourceId" uuid NOT NULL,
 "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"readAt" timestamptz(3),
 CHECK("readAt" IS NULL OR "readAt">="createdAt")
);
CREATE INDEX "RecipientInboxItem_recipientAccountId_createdAt_id_idx" ON "RecipientInboxItem"("recipientAccountId","createdAt","id");
CREATE TABLE "RecipientInboxOperation" (
 "ownerScope" varchar(200) NOT NULL,"operationId" uuid NOT NULL,
 "notificationId" uuid NOT NULL REFERENCES "RecipientInboxItem"("id") ON DELETE RESTRICT,
 "result" jsonb NOT NULL,"createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY("ownerScope","operationId")
);
CREATE FUNCTION protect_recipient_inbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Inbox history cannot be deleted'; END IF;
 IF ROW(NEW."id",NEW."eventId",NEW."producerScope",NEW."recipientAccountId",NEW."kind",NEW."resourceId",NEW."createdAt") IS DISTINCT FROM ROW(OLD."id",OLD."eventId",OLD."producerScope",OLD."recipientAccountId",OLD."kind",OLD."resourceId",OLD."createdAt") OR (OLD."readAt" IS NOT NULL AND NEW."readAt" IS DISTINCT FROM OLD."readAt") THEN RAISE EXCEPTION 'Inbox binding is immutable'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER "RecipientInboxItem_history" BEFORE UPDATE OR DELETE ON "RecipientInboxItem" FOR EACH ROW EXECUTE FUNCTION protect_recipient_inbox();
CREATE FUNCTION protect_inbox_operation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Inbox operation history is immutable'; END; $$;
CREATE TRIGGER "RecipientInboxOperation_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "RecipientInboxOperation" EXECUTE FUNCTION protect_inbox_operation();
CREATE TRIGGER "RecipientInboxItem_no_truncate" BEFORE TRUNCATE ON "RecipientInboxItem" EXECUTE FUNCTION protect_inbox_operation();
