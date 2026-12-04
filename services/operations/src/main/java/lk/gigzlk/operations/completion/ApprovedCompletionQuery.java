package lk.gigzlk.operations.completion;

import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.UUID;

/** Exact expected binding supplied by the caller for independent authorization. */
public record ApprovedCompletionQuery(
        UUID submissionId, String assignmentId, String workerIdentity, String publisherIdentity
) {
    public ApprovedCompletionQuery {
        Objects.requireNonNull(submissionId, "submissionId is required");
        requireReference(assignmentId, 200, "assignmentId");
        requireReference(workerIdentity, 1024, "workerIdentity");
        requireReference(publisherIdentity, 1024, "publisherIdentity");
        if (workerIdentity.getBytes(StandardCharsets.UTF_8).length > 1024
                || publisherIdentity.getBytes(StandardCharsets.UTF_8).length > 1024) {
            throw new IllegalArgumentException("Completion identity exceeds the byte limit");
        }
    }

    private static void requireReference(String value, int maxLength, String field) {
        if (value == null || value.isBlank() || value.length() > maxLength || !value.equals(value.strip())
                || value.codePoints().anyMatch(Character::isISOControl)
                || !StandardCharsets.UTF_8.newEncoder().canEncode(value)) {
            throw new IllegalArgumentException("Invalid " + field);
        }
    }
}