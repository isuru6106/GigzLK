-- Additive only: existing holdActive values remain unattributed restrictions.
CREATE TABLE "PaymentHold" (
    "ownerScope" VARCHAR(200) NOT NULL,
    "holdReference" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "binding" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMPTZ(3),
    CONSTRAINT "PaymentHold_pkey" PRIMARY KEY ("ownerScope", "holdReference"),
    CONSTRAINT "PaymentHold_paymentId_fkey" FOREIGN KEY ("paymentId")
        REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PaymentHold_paymentId_removedAt_idx" ON "PaymentHold"("paymentId", "removedAt");

CREATE TABLE "PaymentHoldOperation" (
    "ownerScope" VARCHAR(200) NOT NULL,
    "operationId" UUID NOT NULL,
    "binding" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentHoldOperation_pkey" PRIMARY KEY ("ownerScope", "operationId")
);

-- Durable bindings/outcomes are append-only. Hold removal is monotonic.
CREATE FUNCTION protect_payment_hold_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Payment hold history cannot be deleted';
    END IF;
    IF NEW."ownerScope" IS DISTINCT FROM OLD."ownerScope"
       OR NEW."holdReference" IS DISTINCT FROM OLD."holdReference"
       OR NEW."paymentId" IS DISTINCT FROM OLD."paymentId"
       OR NEW."binding" IS DISTINCT FROM OLD."binding"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR OLD."removedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'Payment hold binding and removal history are immutable';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER payment_hold_history BEFORE UPDATE OR DELETE ON "PaymentHold"
    FOR EACH ROW EXECUTE FUNCTION protect_payment_hold_history();

CREATE FUNCTION protect_payment_hold_operation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Payment hold operation history is immutable';
END;
$$;
CREATE TRIGGER payment_hold_operation_history BEFORE UPDATE OR DELETE ON "PaymentHoldOperation"
    FOR EACH ROW EXECUTE FUNCTION protect_payment_hold_operation();
CREATE TRIGGER payment_hold_no_truncate BEFORE TRUNCATE ON "PaymentHold"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_payment_hold_operation();
CREATE TRIGGER payment_hold_operation_no_truncate BEFORE TRUNCATE ON "PaymentHoldOperation"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_payment_hold_operation();
