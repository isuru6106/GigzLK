-- No accepting control rows, roles, keys or grants. Owner applies explicitly.
CREATE TABLE "AuthPhase3ResetIssue" (
 "callerIssuer" text NOT NULL, "operationId" uuid NOT NULL,
 "accountId" uuid NOT NULL REFERENCES "Account"(id) ON DELETE RESTRICT,
 "grantId" text NOT NULL, "grantVersion" integer NOT NULL CHECK ("grantVersion">0),
 "workerIssuer" text NOT NULL, "restoreEpoch" uuid NOT NULL,
 "createdAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY("callerIssuer","operationId"),
 FOREIGN KEY("callerIssuer","operationId") REFERENCES "PasswordResetRequest"("callerIssuer","operationId") ON DELETE RESTRICT
);
CREATE FUNCTION phase3_reset_issue_retain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Reset issue reservations are immutable retained recovery evidence'; END $$;
CREATE TRIGGER phase3_reset_issue_immutable BEFORE UPDATE OR DELETE ON "AuthPhase3ResetIssue"
 FOR EACH ROW EXECUTE FUNCTION phase3_reset_issue_retain();
CREATE TRIGGER phase3_reset_issue_no_truncate BEFORE TRUNCATE ON "AuthPhase3ResetIssue"
 FOR EACH STATEMENT EXECUTE FUNCTION phase3_reset_issue_retain();
