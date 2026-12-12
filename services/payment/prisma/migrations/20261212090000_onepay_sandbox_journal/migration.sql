-- Only synthetic/sandbox evidence. No change to fundedAt, holds or live ledger.
BEGIN;
-- Serialize backfill and constraint installation against an old S1 writer.
-- After cutover, a writer omitting the journal fails closed at commit.
LOCK TABLE "OnePaySandboxReceipt" IN ACCESS EXCLUSIVE MODE;
CREATE TABLE "OnePaySandboxJournal" (
 "attemptId" uuid PRIMARY KEY REFERENCES "OnePaySandboxReceipt"("attemptId") ON DELETE RESTRICT,
 "debitMinor" bigint NOT NULL CHECK("debitMinor">0), "creditMinor" bigint NOT NULL,
 "commissionQuoteMinor" bigint NOT NULL, "netQuoteMinor" bigint NOT NULL,
 "currency" "Currency" NOT NULL DEFAULT 'LKR', "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK("debitMinor"="creditMinor"), CHECK("commissionQuoteMinor"=("debitMinor"+5)/10),
 CHECK("netQuoteMinor"="debitMinor"-"commissionQuoteMinor")
);
-- Preserve any earlier S1 receipts, without claiming new provider evidence.
INSERT INTO "OnePaySandboxJournal"("attemptId","debitMinor","creditMinor","commissionQuoteMinor","netQuoteMinor","currency")
 SELECT "attemptId","grossMinor","grossMinor",("grossMinor"+5)/10,"grossMinor"-("grossMinor"+5)/10,"currency"
 FROM "OnePaySandboxReceipt";
CREATE TRIGGER "OnePaySandboxJournal_history" BEFORE UPDATE OR DELETE OR TRUNCATE ON "OnePaySandboxJournal"
 EXECUTE FUNCTION reject_onepay_sandbox_history_mutation();
CREATE FUNCTION validate_onepay_sandbox_journal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; valid boolean;
BEGIN
 target:=NEW."attemptId";
 EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I."OnePaySandboxReceipt" r JOIN %I."OnePaySandboxJournal" j USING ("attemptId") WHERE r."attemptId"=$1 AND r."grossMinor"=j."debitMinor" AND r."currency"=j."currency")',TG_TABLE_SCHEMA,TG_TABLE_SCHEMA) INTO valid USING target;
 IF NOT valid THEN RAISE EXCEPTION 'Sandbox receipt and journal must match atomically'; END IF;
 RETURN NEW;
END; $$;
CREATE CONSTRAINT TRIGGER "OnePaySandboxReceipt_journal" AFTER INSERT ON "OnePaySandboxReceipt"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_onepay_sandbox_journal();
CREATE CONSTRAINT TRIGGER "OnePaySandboxJournal_receipt" AFTER INSERT ON "OnePaySandboxJournal"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_onepay_sandbox_journal();
COMMIT;
