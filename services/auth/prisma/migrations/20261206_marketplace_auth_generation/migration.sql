-- Separate Marketplace issuance fence; password credentialVersion is unchanged.
ALTER TABLE "Account"
  ADD COLUMN "marketplaceAuthGeneration" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Account"
  ADD CONSTRAINT "Account_marketplace_auth_generation_positive"
  CHECK ("marketplaceAuthGeneration" >= 1);
