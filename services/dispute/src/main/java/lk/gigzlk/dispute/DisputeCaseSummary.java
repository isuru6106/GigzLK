package lk.gigzlk.dispute;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * Minimal internal case-summary projection.
 *
 * This is not an approved public API response contract.
 * Live field-level disclosure remains subject to review.
 *
 * Contains no descriptions, actor identities, history, notes or evidence.
 */
public record DisputeCaseSummary(
        UUID caseId,
        String assignmentId,
        String status,
        long version,
        Instant createdAt,
        Instant updatedAt) {

    public DisputeCaseSummary {
        Objects.requireNonNull(caseId, "caseId");
        Objects.requireNonNull(assignmentId, "assignmentId");
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(updatedAt, "updatedAt");

        if (assignmentId.isBlank() || assignmentId.indexOf('\0') >= 0) {
            throw new IllegalArgumentException(
                "assignmentId must contain valid nonblank text"
            );
        }

        if (!status.equals("OPEN") && !status.equals("UNDER_REVIEW")
                && !status.equals("AWAITING_RESPONSE")
                && !status.equals("RESOLVED")
                && !status.equals("WITHDRAWN")
                && !status.equals("CLOSED")) {
            throw new IllegalArgumentException(
                "Unsupported case summary status"
            );
        }

        if (version < 1) {
            throw new IllegalArgumentException(
                "Case version must be positive"
            );
        }

        if (updatedAt.isBefore(createdAt)) {
            throw new IllegalArgumentException(
                "Case timestamps are inconsistent"
            );
        }
    }

    /**
     * Capability availability, not an individual financial operation status.
     * No Payment lookup or financial action is performed.
     */
    public FinancialCapability financialCapability() {
        return FinancialCapability.UNAVAILABLE;
    }

    public enum FinancialCapability {
        UNAVAILABLE
    }

    @Override
    public String toString() {
        return "DisputeCaseSummary[redacted]";
    }
}