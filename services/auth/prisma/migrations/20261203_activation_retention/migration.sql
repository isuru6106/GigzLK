ALTER TABLE "AuthAdmissionReservation"
    ADD COLUMN "retentionReleaseId" CHAR(64),
    ADD COLUMN "retentionReleasedAt" TIMESTAMPTZ(3);

ALTER TABLE "AuthAdmissionReservation"
ADD CONSTRAINT "AuthAdmissionReservation_retention_release_pair"
CHECK (
    ("retentionReleaseId" IS NULL) =
    ("retentionReleasedAt" IS NULL)
),
ADD CONSTRAINT "AuthAdmissionReservation_retention_release_id_valid"
CHECK (
    "retentionReleaseId" IS NULL
    OR "retentionReleaseId" ~ '^[0-9a-f]{64}$'
),
ADD CONSTRAINT "AuthAdmissionReservation_retention_release_valid"
CHECK (
    "retentionReleasedAt" IS NULL
    OR (
        "activationAcknowledgedAt" IS NOT NULL
        AND "activationConfirmationUntil" IS NOT NULL
        AND "state" IN ('CANCELLED', 'EXPIRED')
        AND "reconciliationPending" = false
        AND "retentionReleasedAt" >= "activationConfirmationUntil"
        AND "retentionReleasedAt" >= "recoveryExpiresAt"
    )
);
