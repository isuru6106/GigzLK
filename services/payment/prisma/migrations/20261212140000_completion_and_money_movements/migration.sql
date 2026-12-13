
BEGIN;
CREATE TABLE "PaymentCompletionBinding" (
 "paymentId" UUID PRIMARY KEY REFERENCES "Payment"("id") ON DELETE RESTRICT,
 "evidence" JSONB NOT NULL,
 "workerAccountId" UUID NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("evidence"->>'workerAccountId' = "workerAccountId"::text)
);
CREATE TRIGGER "PaymentCompletionBinding_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "PaymentCompletionBinding" FOR EACH STATEMENT EXECUTE FUNCTION reject_release_ledger_mutation();
CREATE TYPE "MoneyMovementKind" AS ENUM ('REFUND','WITHDRAWAL');
CREATE TYPE "MoneyMovementState" AS ENUM ('REQUESTED','PROCESSING','PAID','FAILED');
CREATE TABLE "MoneyMovement" (
 "id" UUID PRIMARY KEY,
 "ownerScope" VARCHAR(200) NOT NULL,
 "operationId" UUID NOT NULL,
 "kind" "MoneyMovementKind" NOT NULL,
 "paymentId" UUID REFERENCES "Payment"("id") ON DELETE RESTRICT,
 "workerAccountId" UUID,
 "amountMinor" BIGINT NOT NULL CHECK ("amountMinor">0 AND "amountMinor"<=9007199254740991),
 "currency" "Currency" NOT NULL DEFAULT 'LKR',
 "state" "MoneyMovementState" NOT NULL DEFAULT 'REQUESTED',
 "providerReference" VARCHAR(128),
 "version" INTEGER NOT NULL DEFAULT 0 CHECK ("version">=0),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CHECK (("kind"='REFUND' AND "paymentId" IS NOT NULL AND "workerAccountId" IS NULL) OR ("kind"='WITHDRAWAL' AND "paymentId" IS NULL AND "workerAccountId" IS NOT NULL))
);
CREATE UNIQUE INDEX "MoneyMovement_ownerScope_operationId_key" ON "MoneyMovement"("ownerScope","operationId");
CREATE UNIQUE INDEX "MoneyMovement_providerReference_key" ON "MoneyMovement"("providerReference");
CREATE INDEX "MoneyMovement_workerAccountId_createdAt_id_idx" ON "MoneyMovement"("workerAccountId","createdAt","id");
CREATE INDEX "MoneyMovement_paymentId_state_idx" ON "MoneyMovement"("paymentId","state");
CREATE TABLE "MovementJournal" (
 "id" UUID PRIMARY KEY,
 "movementId" UUID NOT NULL REFERENCES "MoneyMovement"("id") ON DELETE RESTRICT,
 "phase" VARCHAR(16) NOT NULL CHECK ("phase" IN ('RESERVE','SETTLE','RESTORE')),
 "debitAccount" VARCHAR(32) NOT NULL,
 "creditAccount" VARCHAR(32) NOT NULL,
 "debitMinor" BIGINT NOT NULL CHECK ("debitMinor">0),
 "creditMinor" BIGINT NOT NULL CHECK ("creditMinor"="debitMinor"),
 "currency" "Currency" NOT NULL DEFAULT 'LKR',
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK ("debitAccount"<>"creditAccount")
);
CREATE UNIQUE INDEX "MovementJournal_movementId_phase_key" ON "MovementJournal"("movementId","phase");
CREATE TRIGGER "MovementJournal_immutable" BEFORE UPDATE OR DELETE OR TRUNCATE ON "MovementJournal" FOR EACH STATEMENT EXECUTE FUNCTION reject_release_ledger_mutation();
CREATE FUNCTION guard_money_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Money movement history is durable'; END IF;
 IF (NEW."id",NEW."ownerScope",NEW."operationId",NEW."kind",NEW."paymentId",NEW."workerAccountId",NEW."amountMinor",NEW."currency",NEW."createdAt") IS DISTINCT FROM (OLD."id",OLD."ownerScope",OLD."operationId",OLD."kind",OLD."paymentId",OLD."workerAccountId",OLD."amountMinor",OLD."currency",OLD."createdAt") THEN RAISE EXCEPTION 'Money movement binding is immutable'; END IF;
 IF OLD."state" IN ('PAID','FAILED') OR NEW."version"<>OLD."version"+1 OR NOT ((OLD."state"='REQUESTED' AND NEW."state" IN ('PROCESSING','FAILED')) OR (OLD."state"='PROCESSING' AND NEW."state" IN ('PAID','FAILED'))) OR (OLD."providerReference" IS NOT NULL AND NEW."providerReference" IS DISTINCT FROM OLD."providerReference") THEN RAISE EXCEPTION 'Invalid money movement transition'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER "MoneyMovement_transition" BEFORE UPDATE OR DELETE ON "MoneyMovement" FOR EACH ROW EXECUTE FUNCTION guard_money_movement();
CREATE FUNCTION validate_movement_journal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target UUID; valid BOOLEAN;
BEGIN
 IF TG_TABLE_NAME='MoneyMovement' THEN target := NEW."id"; ELSE target := NEW."movementId"; END IF;
 EXECUTE format($q$
 SELECT EXISTS (SELECT 1 FROM %I."MoneyMovement" m WHERE m."id"=$1
 AND EXISTS(SELECT 1 FROM %I."MovementJournal" j WHERE j."movementId"=m."id" AND j."phase"='RESERVE' AND j."debitMinor"=m."amountMinor" AND j."currency"=m."currency" AND j."debitAccount"=CASE WHEN m."kind"='REFUND' THEN 'PROTECTED_FUNDS' ELSE 'WORKER_PAYABLE' END AND j."creditAccount"=CASE WHEN m."kind"='REFUND' THEN 'REFUND_RESERVED' ELSE 'WITHDRAWAL_RESERVED' END)
 AND (m."state" NOT IN ('PAID','FAILED') OR EXISTS(SELECT 1 FROM %I."MovementJournal" j WHERE j."movementId"=m."id" AND j."phase"=CASE WHEN m."state"='PAID' THEN 'SETTLE' ELSE 'RESTORE' END AND j."debitMinor"=m."amountMinor" AND j."currency"=m."currency" AND j."debitAccount"=CASE WHEN m."kind"='REFUND' THEN 'REFUND_RESERVED' ELSE 'WITHDRAWAL_RESERVED' END AND j."creditAccount"=CASE WHEN m."state"='PAID' THEN 'PROVIDER_CLEARING' WHEN m."kind"='REFUND' THEN 'PROTECTED_FUNDS' ELSE 'WORKER_PAYABLE' END))
 AND NOT EXISTS(SELECT 1 FROM %I."MovementJournal" j WHERE j."movementId"=m."id" AND j."phase"<>'RESERVE' AND (j."phase"<>CASE WHEN m."state"='PAID' THEN 'SETTLE' WHEN m."state"='FAILED' THEN 'RESTORE' ELSE '' END)))
 $q$,TG_TABLE_SCHEMA,TG_TABLE_SCHEMA,TG_TABLE_SCHEMA,TG_TABLE_SCHEMA) INTO valid USING target;
 IF NOT valid THEN RAISE EXCEPTION 'Money movement journal mismatch'; END IF;
 RETURN NEW;
END; $$;
CREATE CONSTRAINT TRIGGER "MoneyMovement_journal_valid" AFTER INSERT OR UPDATE ON "MoneyMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_movement_journal();
CREATE CONSTRAINT TRIGGER "MovementJournal_valid" AFTER INSERT ON "MovementJournal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_movement_journal();

CREATE TRIGGER "MoneyMovement_no_truncate" BEFORE TRUNCATE ON "MoneyMovement" FOR EACH STATEMENT EXECUTE FUNCTION reject_release_ledger_mutation();
CREATE FUNCTION require_release_completion_binding() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE valid BOOLEAN;
BEGIN
 EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I."PaymentCompletionBinding" b JOIN %I."Payment" p ON p."id"=b."paymentId" WHERE b."paymentId"=$1 AND b."evidence"->>''assignmentId''=p."assignmentId"::text AND p."approvedAt" IS NOT NULL)',TG_TABLE_SCHEMA,TG_TABLE_SCHEMA) INTO valid USING NEW."paymentId";
 IF NOT valid THEN RAISE EXCEPTION 'Exact completion binding required for new release'; END IF;
 RETURN NEW;
END; $$;
CREATE CONSTRAINT TRIGGER "ReleaseJournal_completion_binding" AFTER INSERT ON "ReleaseJournal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_release_completion_binding();
COMMIT;
