-- Additive evidence only; no new runtime/provider or delivery activation.
ALTER TABLE "PasswordResetProof" ADD COLUMN "supersededAt" TIMESTAMPTZ(3);
ALTER TABLE "PasswordResetProof" ADD CONSTRAINT "PasswordResetProof_superseded_time"
CHECK ("supersededAt" IS NULL OR ("supersededAt">="createdAt" AND "consumedAt" IS NULL));
