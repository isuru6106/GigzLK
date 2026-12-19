-- No automatic grant provisioning or accepting browser/reset activation.
CREATE TABLE "PasswordResetRateControl" (
 "id" text PRIMARY KEY CHECK("id"='reset-v1'),"enabled" boolean NOT NULL DEFAULT false,
 "keyId" varchar(32),"keyFingerprint" char(64),"retainedLimit" integer CHECK("retainedLimit">0),
 CHECK(NOT "enabled" OR ("keyId" IS NOT NULL AND "keyFingerprint" IS NOT NULL AND "retainedLimit" IS NOT NULL))
);
INSERT INTO "PasswordResetRateControl"("id") VALUES('reset-v1');
CREATE TABLE "PasswordResetRateAttempt" (
 "callerIssuer" varchar(255) NOT NULL,"operationId" uuid NOT NULL,"keyId" varchar(32) NOT NULL,
 "emailDigest" char(64) NOT NULL CHECK("emailDigest" ~ '^[0-9a-f]{64}$'),
 "ipDigest" char(64) NOT NULL CHECK("ipDigest" ~ '^[0-9a-f]{64}$'),
 "decision" text NOT NULL CHECK("decision" IN ('ISSUE_ALLOWED','EMAIL_SUPPRESSED','IP_THROTTLED')),
 "createdAt" timestamptz(3) NOT NULL,PRIMARY KEY("callerIssuer","operationId")
);
CREATE INDEX "reset_rate_email_window" ON "PasswordResetRateAttempt"("keyId","emailDigest","createdAt");
CREATE INDEX "reset_rate_ip_window" ON "PasswordResetRateAttempt"("keyId","ipDigest","createdAt");
CREATE FUNCTION retain_reset_rate_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Reset admission identities are retained'; END $$;
CREATE TRIGGER retain_reset_rate_identity BEFORE UPDATE OR DELETE ON "PasswordResetRateAttempt" FOR EACH ROW EXECUTE FUNCTION retain_reset_rate_identity();
CREATE TRIGGER retain_reset_rate_all BEFORE TRUNCATE ON "PasswordResetRateAttempt" FOR EACH STATEMENT EXECUTE FUNCTION retain_reset_rate_identity();
