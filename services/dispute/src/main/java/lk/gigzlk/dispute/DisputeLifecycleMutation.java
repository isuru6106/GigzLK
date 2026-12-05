package lk.gigzlk.dispute;

import java.util.Objects;
import java.util.UUID;

/** Validated internal command. Outcome codes remain opaque pending live policy review. */
public record DisputeLifecycleMutation(
        DisputeAuthorization.Operation operation,
        UUID caseId,
        long expectedVersion,
        UUID responseRequestId,
        String text,
        String outcomeCode) {

    public DisputeLifecycleMutation {
        Objects.requireNonNull(operation, "operation");
        Objects.requireNonNull(caseId, "caseId");
        if (expectedVersion < 1 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException("Unsupported expectedVersion");
        }
        int maximum = switch (operation) {
            case RESPOND, RESOLVE -> 4000;
            case WITHDRAW, CLOSE -> 2000;
            default -> throw new IllegalArgumentException("Unsupported lifecycle operation");
        };
        requireText(text, maximum);
        if (operation == DisputeAuthorization.Operation.RESOLVE) {
            requireText(outcomeCode, 100);
        }
        else if (outcomeCode != null) {
            throw new IllegalArgumentException("Outcome code requires RESOLVE");
        }
        if (operation != DisputeAuthorization.Operation.RESPOND && responseRequestId != null) {
            throw new IllegalArgumentException("Request reference requires RESPOND");
        }
    }

    private static void requireText(String value, int maximum) {
        if (value == null || value.isBlank() || value.indexOf('\0') >= 0
                || value.codePointCount(0, value.length()) > maximum) {
            throw new IllegalArgumentException("Invalid bounded lifecycle text");
        }
    }

    @Override
    public String toString() {
        return "DisputeLifecycleMutation[redacted]";
    }
}
