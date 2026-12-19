-- Isolated account-independent request custody. Never starts an accepting worker.
CREATE TABLE "PasswordResetRequestControl" (
 "id" text PRIMARY KEY CHECK("id"='reset-requests-v1'),"enabled" boolean NOT NULL DEFAULT false,
 "keyId" varchar(32),"keyFingerprint" char(64),"retainedLimit" integer CHECK("retainedLimit">0),
 CHECK(NOT "enabled" OR("keyId" IS NOT NULL AND "keyFingerprint" IS NOT NULL AND "retainedLimit" IS NOT NULL))
);
INSERT INTO "PasswordResetRequestControl"("id") VALUES('reset-requests-v1');
CREATE TABLE "PasswordResetRequest" (
 "callerIssuer" varchar(255) NOT NULL,"operationId" uuid NOT NULL,"keyId" varchar(32) NOT NULL,
 "requestDigest" char(64) NOT NULL CHECK("requestDigest" ~ '^[0-9a-f]{64}$'),"encryptedEmail" text NOT NULL,
 "state" text NOT NULL CHECK("state" IN ('PENDING','PROCESSING','SUPPRESSED','DONE','UNCERTAIN')),
 "createdAt" timestamptz(3) NOT NULL,"updatedAt" timestamptz(3) NOT NULL,
 PRIMARY KEY("callerIssuer","operationId"),
 FOREIGN KEY("callerIssuer","operationId") REFERENCES "PasswordResetRateAttempt"("callerIssuer","operationId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE FUNCTION protect_reset_request_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Reset request identity is retained'; END IF;
 IF (NEW."callerIssuer",NEW."operationId",NEW."keyId",NEW."requestDigest",NEW."encryptedEmail",NEW."createdAt") IS DISTINCT FROM
    (OLD."callerIssuer",OLD."operationId",OLD."keyId",OLD."requestDigest",OLD."encryptedEmail",OLD."createdAt") THEN RAISE EXCEPTION 'Immutable reset request'; END IF;
 IF NOT ((OLD.state='PENDING' AND NEW.state='PROCESSING') OR (OLD.state='PROCESSING' AND NEW.state IN ('DONE','UNCERTAIN'))) THEN RAISE EXCEPTION 'Invalid reset request transition'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_reset_request BEFORE UPDATE OR DELETE ON "PasswordResetRequest" FOR EACH ROW EXECUTE FUNCTION protect_reset_request_identity();
CREATE TRIGGER retain_reset_requests BEFORE TRUNCATE ON "PasswordResetRequest" FOR EACH STATEMENT EXECUTE FUNCTION protect_reset_request_identity();
