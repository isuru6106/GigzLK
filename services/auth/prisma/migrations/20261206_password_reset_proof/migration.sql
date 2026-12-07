-- Isolated reset-proof foundation. No delivery grant, route or cleanup enabled.
CREATE TABLE "PasswordResetProof" (
  "id" UUID PRIMARY KEY,
  "accountId" UUID NOT NULL REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "callerIssuer" VARCHAR(255) NOT NULL CHECK (length(btrim("callerIssuer")) > 0),
  "emailNormalized" VARCHAR(254) NOT NULL,
  "digestVersion" VARCHAR(32) NOT NULL CHECK ("digestVersion" = 'gpr1-sha256-v1'),
  "digest" VARCHAR(64) NOT NULL CHECK (length("digest") = 64 AND "digest" ~ '^[0-9a-f]{64}$'),
  "issuedCredentialVersion" INTEGER NOT NULL CHECK ("issuedCredentialVersion" >= 1),
  "issuedMarketplaceGeneration" INTEGER NOT NULL CHECK ("issuedMarketplaceGeneration" >= 1),
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "consumedAt" TIMESTAMPTZ(3),
  CONSTRAINT "PasswordResetProof_deadlines" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "PasswordResetProof_consumed_time" CHECK ("consumedAt" IS NULL OR
    ("consumedAt" >= "createdAt" AND "consumedAt" < "expiresAt"))
);
CREATE UNIQUE INDEX "PasswordResetProof_digestVersion_digest_key" ON "PasswordResetProof"("digestVersion", "digest");
CREATE INDEX "PasswordResetProof_accountId_expiresAt_idx" ON "PasswordResetProof"("accountId", "expiresAt");
CREATE INDEX "PasswordResetProof_expiresAt_id_idx" ON "PasswordResetProof"("expiresAt", "id");
