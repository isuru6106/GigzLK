package lk.gigzlk.operations.completion;

import java.time.Instant;
import java.util.UUID;

public record WorkSubmission(
        UUID id, String assignmentId, String workerIdentity, String workReference,
        Instant submittedAt, String publisherIdentity, Instant approvedAt
) {
}