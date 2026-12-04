package lk.gigzlk.operations.completion;

import java.time.Instant;
import java.util.UUID;

public record ApprovedCompletion(UUID submissionId, Instant approvedAt) {
}