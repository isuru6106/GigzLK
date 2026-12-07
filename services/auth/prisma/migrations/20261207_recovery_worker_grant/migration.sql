-- No production grants are inserted. Cancellation only, not disclosure/issuance.
CREATE TABLE "AuthRecoveryWorkerGrant" (
  id UUID PRIMARY KEY, version INTEGER NOT NULL CHECK (version>0),
  "workerIssuer" VARCHAR(255) NOT NULL CHECK (length(btrim("workerIssuer"))>0),
  "workerSubject" VARCHAR(255) NOT NULL CHECK (length(btrim("workerSubject"))>0),
  "serviceAudience" VARCHAR(255) NOT NULL CHECK (length(btrim("serviceAudience"))>0),
  "grantIssuer" VARCHAR(255) NOT NULL CHECK (length(btrim("grantIssuer"))>0),
  "callerIssuer" VARCHAR(255) NOT NULL CHECK (length(btrim("callerIssuer"))>0),
  "contextBinding" VARCHAR(255) NOT NULL CHECK (length(btrim("contextBinding"))>0),
  "namespaceId" UUID NOT NULL, "admissionEpoch" UUID NOT NULL, "attemptComponent" UUID NOT NULL,
  "restoreEpoch" UUID NOT NULL, "issuedAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL, "revokedAt" TIMESTAMPTZ(3),
  CHECK ("expiresAt">"issuedAt"),
  FOREIGN KEY ("namespaceId","admissionEpoch") REFERENCES "AuthAdmissionNamespace"(id,epoch) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE FUNCTION auth_recovery_grant_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'Recovery grant history is retained' USING ERRCODE='23514'; END IF;
  IF (to_jsonb(NEW)-'revokedAt') IS DISTINCT FROM (to_jsonb(OLD)-'revokedAt') OR
    OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL THEN
    RAISE EXCEPTION 'Recovery grant identity is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER auth_recovery_grant_retained BEFORE UPDATE OR DELETE ON "AuthRecoveryWorkerGrant"
  FOR EACH ROW EXECUTE FUNCTION auth_recovery_grant_history();
CREATE TRIGGER auth_recovery_grant_no_truncate BEFORE TRUNCATE ON "AuthRecoveryWorkerGrant"
  FOR EACH STATEMENT EXECUTE FUNCTION auth_recovery_grant_history();
