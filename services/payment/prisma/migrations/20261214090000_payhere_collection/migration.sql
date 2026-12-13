-- Additive provider separation. No OnePay history is renamed, removed or re-funded.
BEGIN;
CREATE TABLE "PayHereAttempt" (
 "id" uuid PRIMARY KEY, "ownerScope" varchar(200) NOT NULL, "operationId" uuid NOT NULL,
 "paymentId" uuid NOT NULL UNIQUE REFERENCES "Payment"("id") ON DELETE RESTRICT,
 "assignmentId" uuid NOT NULL, "orderId" varchar(26) NOT NULL UNIQUE CHECK("orderId" ~ '^PH[A-F0-9]{24}$'),
 "merchantId" varchar(20) NOT NULL, "environment" varchar(16) NOT NULL DEFAULT 'SANDBOX' CHECK("environment"='SANDBOX'),
 "provider" varchar(16) NOT NULL DEFAULT 'PAYHERE' CHECK("provider"='PAYHERE'),
 "grossMinor" bigint NOT NULL CHECK("grossMinor">0), "currency" "Currency" NOT NULL DEFAULT 'LKR',
 "configBinding" varchar(64) NOT NULL, "checkoutExposed" boolean NOT NULL DEFAULT false,
 "state" varchar(24) NOT NULL DEFAULT 'RESERVED' CHECK("state" IN ('RESERVED','CHECKOUT_PREPARED','PENDING','CANCELLED','FAILED','COLLECTED','CHARGEDBACK')),
 "providerPaymentId" varchar(64), "reviewRequired" boolean NOT NULL DEFAULT false,
 "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("ownerScope","operationId"), UNIQUE("merchantId","environment","providerPaymentId")
);
CREATE TABLE "PayHereNotifyReceipt" (
 "attemptId" uuid NOT NULL REFERENCES "PayHereAttempt"("id") ON DELETE RESTRICT,
 "statusCode" varchar(2) NOT NULL CHECK("statusCode" IN ('2','0','-1','-2','-3')),
 "fingerprint" varchar(64) NOT NULL, "providerPaymentId" varchar(64) NOT NULL,
 "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY("attemptId","statusCode")
);
CREATE TABLE "PayHereCollectionJournal" (
 "attemptId" uuid NOT NULL REFERENCES "PayHereAttempt"("id") ON DELETE RESTRICT,
 "phase" varchar(16) NOT NULL CHECK("phase" IN ('COLLECTION','CHARGEBACK')),
 "debitAccount" varchar(32) NOT NULL, "creditAccount" varchar(32) NOT NULL,
 "debitMinor" bigint NOT NULL CHECK("debitMinor">0), "creditMinor" bigint NOT NULL,
 "commissionQuoteMinor" bigint NOT NULL, "netQuoteMinor" bigint NOT NULL,
 "currency" "Currency" NOT NULL DEFAULT 'LKR', "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY("attemptId","phase"), CHECK("debitMinor"="creditMinor"),
 CHECK("commissionQuoteMinor"=("debitMinor"+5)/10 AND "netQuoteMinor"="debitMinor"-"commissionQuoteMinor"),
 CHECK(("phase"='COLLECTION' AND "debitAccount"='SANDBOX_PROVIDER_CLEARING' AND "creditAccount"='SANDBOX_COLLECTION') OR
       ("phase"='CHARGEBACK' AND "debitAccount"='SANDBOX_COLLECTION' AND "creditAccount"='SANDBOX_PROVIDER_CLEARING'))
);
CREATE TABLE "PayHereCollectionEvent" (
 "eventId" uuid PRIMARY KEY, "attemptId" uuid NOT NULL REFERENCES "PayHereAttempt"("id") ON DELETE RESTRICT,
 "phase" varchar(16) NOT NULL CHECK("phase" IN ('COLLECTION','CHARGEBACK')),
 "enabled" boolean NOT NULL DEFAULT false CHECK(NOT "enabled"), "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("attemptId","phase")
);
CREATE FUNCTION reject_payhere_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'PayHere financial history is immutable'; END; $$;
CREATE TRIGGER "PayHereNotifyReceipt_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PayHereNotifyReceipt" FOR EACH STATEMENT EXECUTE FUNCTION reject_payhere_history_mutation();
CREATE TRIGGER "PayHereCollectionJournal_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PayHereCollectionJournal" FOR EACH STATEMENT EXECUTE FUNCTION reject_payhere_history_mutation();
CREATE TRIGGER "PayHereCollectionEvent_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PayHereCollectionEvent" FOR EACH STATEMENT EXECUTE FUNCTION reject_payhere_history_mutation();
CREATE FUNCTION protect_payhere_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE legacy boolean; funded boolean;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Collection reservations are retained'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (to_jsonb(OLD)-ARRAY['checkoutExposed','state','providerPaymentId','reviewRequired']) IS DISTINCT FROM
     (to_jsonb(NEW)-ARRAY['checkoutExposed','state','providerPaymentId','reviewRequired']) OR
     (OLD."checkoutExposed" AND NOT NEW."checkoutExposed") OR (OLD."reviewRequired" AND NOT NEW."reviewRequired") OR
     (OLD."providerPaymentId" IS NOT NULL AND OLD."providerPaymentId" IS DISTINCT FROM NEW."providerPaymentId") OR
     (OLD."state"='CHARGEDBACK' AND NEW."state"<>'CHARGEDBACK') OR
     (OLD."state"='COLLECTED' AND NEW."state" NOT IN ('COLLECTED','CHARGEDBACK')) THEN
    RAISE EXCEPTION 'Immutable collection binding or terminal state';
  END IF;
 ELSE
  EXECUTE format('SELECT "fundedAt" IS NOT NULL OR "releasedAt" IS NOT NULL FROM %I."Payment" WHERE id=$1 FOR UPDATE',TG_TABLE_SCHEMA) INTO funded USING NEW."paymentId";
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I."OnePaySandboxAttempt" WHERE "paymentId"=$1)',TG_TABLE_SCHEMA) INTO legacy USING NEW."paymentId";
  IF legacy OR funded THEN RAISE EXCEPTION 'Existing funding or historical reservation'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER "PayHereAttempt_binding" BEFORE INSERT OR UPDATE OR DELETE ON "PayHereAttempt" FOR EACH ROW EXECUTE FUNCTION protect_payhere_attempt();
CREATE TRIGGER "PayHereAttempt_no_truncate" BEFORE TRUNCATE ON "PayHereAttempt" FOR EACH STATEMENT EXECUTE FUNCTION reject_payhere_history_mutation();
-- Retire old executable writers without changing existing rows or their history.
CREATE FUNCTION deny_retired_collection_writer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Historical provider is retired; preserve original operation for reconciliation'; END; $$;
CREATE TRIGGER "OnePaySandboxAttempt_retired" BEFORE INSERT OR UPDATE ON "OnePaySandboxAttempt" FOR EACH STATEMENT EXECUTE FUNCTION deny_retired_collection_writer();
CREATE FUNCTION validate_payhere_collection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; valid boolean;
BEGIN
 IF TG_TABLE_NAME='PayHereAttempt' THEN target:=NEW."id"; ELSE target:=NEW."attemptId"; END IF;
 EXECUTE format('SELECT
  (a.state NOT IN (''COLLECTED'',''CHARGEDBACK'') OR EXISTS(SELECT 1 FROM %1$I."PayHereNotifyReceipt" r WHERE r."attemptId"=a.id AND r."statusCode"=''2''))
  AND (NOT EXISTS(SELECT 1 FROM %1$I."PayHereNotifyReceipt" r WHERE r."attemptId"=a.id AND r."statusCode"=''2'') OR a.state IN (''COLLECTED'',''CHARGEDBACK''))
  AND (a.state<>''CHARGEDBACK'' OR EXISTS(SELECT 1 FROM %1$I."PayHereNotifyReceipt" r WHERE r."attemptId"=a.id AND r."statusCode"=''-3''))
  AND ((EXISTS(SELECT 1 FROM %1$I."PayHereNotifyReceipt" r WHERE r."attemptId"=a.id AND r."statusCode"=''2'')) = (EXISTS(SELECT 1 FROM %1$I."PayHereCollectionJournal" j WHERE j."attemptId"=a.id AND j.phase=''COLLECTION'')))
  AND ((a.state=''CHARGEDBACK'') = (EXISTS(SELECT 1 FROM %1$I."PayHereCollectionJournal" j WHERE j."attemptId"=a.id AND j.phase=''CHARGEBACK'')))
  AND NOT EXISTS(SELECT 1 FROM %1$I."PayHereCollectionJournal" j WHERE j."attemptId"=a.id AND (j."debitMinor"<>a."grossMinor" OR j.currency<>a.currency OR NOT EXISTS(SELECT 1 FROM %1$I."PayHereCollectionEvent" e WHERE e."attemptId"=j."attemptId" AND e.phase=j.phase)))
  AND NOT EXISTS(SELECT 1 FROM %1$I."PayHereCollectionEvent" e WHERE e."attemptId"=a.id AND NOT EXISTS(SELECT 1 FROM %1$I."PayHereCollectionJournal" j WHERE j."attemptId"=e."attemptId" AND j.phase=e.phase))
 FROM %1$I."PayHereAttempt" a WHERE a.id=$1',TG_TABLE_SCHEMA) INTO valid USING target;
 IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Collection receipt/state/journal/event must match atomically'; END IF;
 RETURN NEW;
END; $$;
CREATE CONSTRAINT TRIGGER "PayHereAttempt_atomic" AFTER INSERT OR UPDATE ON "PayHereAttempt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_payhere_collection();
CREATE CONSTRAINT TRIGGER "PayHereNotifyReceipt_atomic" AFTER INSERT ON "PayHereNotifyReceipt" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_payhere_collection();
CREATE CONSTRAINT TRIGGER "PayHereCollectionJournal_atomic" AFTER INSERT ON "PayHereCollectionJournal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_payhere_collection();
CREATE CONSTRAINT TRIGGER "PayHereCollectionEvent_atomic" AFTER INSERT ON "PayHereCollectionEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_payhere_collection();
COMMIT;
