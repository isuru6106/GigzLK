-- Additive sandbox evidence only. Existing balances, flags and ledgers are untouched.
CREATE TYPE "OnePaySandboxState" AS ENUM ('RESERVED', 'CHECKOUT_READY', 'RECOVERY_PENDING', 'COLLECTED');
CREATE TABLE "OnePaySandboxAttempt" (
  "id" uuid PRIMARY KEY, "ownerScope" varchar(200) NOT NULL,
  "operationId" uuid NOT NULL, "paymentId" uuid NOT NULL UNIQUE REFERENCES "Payment"("id") ON DELETE RESTRICT,
  "assignmentId" uuid NOT NULL, "appId" varchar(200) NOT NULL,
  "grossMinor" bigint NOT NULL CHECK ("grossMinor" BETWEEN 1 AND 9007199254740991),
  "currency" "Currency" NOT NULL DEFAULT 'LKR', "state" "OnePaySandboxState" NOT NULL DEFAULT 'RESERVED',
  "providerTransactionId" varchar(128), "reviewRequired" boolean NOT NULL DEFAULT false,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "collectedAt" timestamptz(3),
  UNIQUE ("ownerScope", "operationId"), UNIQUE ("appId", "providerTransactionId"),
  CHECK (length(btrim("ownerScope")) > 0 AND length(btrim("appId")) > 0),
  CHECK (("state" = 'COLLECTED') = ("collectedAt" IS NOT NULL)),
  CHECK ("state" NOT IN ('CHECKOUT_READY', 'COLLECTED') OR "providerTransactionId" IS NOT NULL)
);
CREATE TABLE "OnePaySandboxReceipt" (
  "attemptId" uuid PRIMARY KEY REFERENCES "OnePaySandboxAttempt"("id") ON DELETE RESTRICT,
  "providerTransactionId" varchar(128) NOT NULL, "grossMinor" bigint NOT NULL,
  "currency" "Currency" NOT NULL DEFAULT 'LKR', "observedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "OnePaySandboxEvent" (
  "eventId" uuid PRIMARY KEY, "attemptId" uuid NOT NULL UNIQUE REFERENCES "OnePaySandboxAttempt"("id") ON DELETE RESTRICT,
  "kind" varchar(64) NOT NULL DEFAULT 'ONEPAY_SANDBOX_COLLECTION_VERIFIED'
    CHECK ("kind" = 'ONEPAY_SANDBOX_COLLECTION_VERIFIED'),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION protect_onepay_sandbox_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Sandbox recovery ownership cannot be deleted'; END IF;
  IF ROW(NEW."id",NEW."ownerScope",NEW."operationId",NEW."paymentId",NEW."assignmentId",NEW."appId",NEW."grossMinor",NEW."currency",NEW."createdAt")
    IS DISTINCT FROM ROW(OLD."id",OLD."ownerScope",OLD."operationId",OLD."paymentId",OLD."assignmentId",OLD."appId",OLD."grossMinor",OLD."currency",OLD."createdAt")
    OR (OLD."providerTransactionId" IS NOT NULL AND NEW."providerTransactionId" IS DISTINCT FROM OLD."providerTransactionId")
    OR (OLD."collectedAt" IS NOT NULL AND NEW."collectedAt" IS DISTINCT FROM OLD."collectedAt")
    OR (OLD."reviewRequired" AND NOT NEW."reviewRequired") THEN
    RAISE EXCEPTION 'Sandbox binding and verified history are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "OnePaySandboxAttempt_history" BEFORE UPDATE OR DELETE ON "OnePaySandboxAttempt"
  FOR EACH ROW EXECUTE FUNCTION protect_onepay_sandbox_attempt();
CREATE FUNCTION reject_onepay_sandbox_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Sandbox evidence cannot be changed or removed'; END;
$$;
CREATE TRIGGER "OnePaySandboxAttempt_no_truncate" BEFORE TRUNCATE ON "OnePaySandboxAttempt"
  EXECUTE FUNCTION reject_onepay_sandbox_history_mutation();
CREATE TRIGGER "OnePaySandboxReceipt_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "OnePaySandboxReceipt"
  EXECUTE FUNCTION reject_onepay_sandbox_history_mutation();
CREATE TRIGGER "OnePaySandboxEvent_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "OnePaySandboxEvent"
  EXECUTE FUNCTION reject_onepay_sandbox_history_mutation();
CREATE FUNCTION validate_onepay_sandbox_collection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; valid boolean;
BEGIN
  IF TG_TABLE_NAME = 'OnePaySandboxAttempt' THEN target := NEW."id"; ELSE target := NEW."attemptId"; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I."OnePaySandboxAttempt" a
    LEFT JOIN %I."OnePaySandboxReceipt" r ON r."attemptId"=a."id"
    LEFT JOIN %I."OnePaySandboxEvent" e ON e."attemptId"=a."id"
    WHERE a."id"=$1 AND ((a."state"<>''COLLECTED'' AND r."attemptId" IS NULL AND e."attemptId" IS NULL)
      OR (a."state"=''COLLECTED'' AND r."providerTransactionId"=a."providerTransactionId"
        AND r."grossMinor"=a."grossMinor" AND r."currency"=a."currency" AND e."attemptId" IS NOT NULL)))',
    TG_TABLE_SCHEMA,TG_TABLE_SCHEMA,TG_TABLE_SCHEMA) INTO valid USING target;
  IF NOT valid THEN RAISE EXCEPTION 'Sandbox collection requires matching atomic receipt and event'; END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER "OnePaySandboxAttempt_complete" AFTER INSERT OR UPDATE ON "OnePaySandboxAttempt"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_onepay_sandbox_collection();
CREATE CONSTRAINT TRIGGER "OnePaySandboxReceipt_complete" AFTER INSERT ON "OnePaySandboxReceipt"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_onepay_sandbox_collection();
CREATE CONSTRAINT TRIGGER "OnePaySandboxEvent_complete" AFTER INSERT ON "OnePaySandboxEvent"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_onepay_sandbox_collection();
