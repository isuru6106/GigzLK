package lk.gigzlk.operations.completion;

import java.util.UUID;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

public interface WorkCompletionAuthorization {
    default ScheduleVerifiedPrincipal requireSubmissionAuthority(String assignmentId, String workReference) {
        throw new AccessDeniedException("Work submission authority is unavailable");
    }

    default ScheduleVerifiedPrincipal requireApprovalAttempt(UUID submissionId) {
        throw new AccessDeniedException("Work approval authority is unavailable");
    }

    default void requirePublisherApproval(ScheduleVerifiedPrincipal publisher, WorkSubmission submission) {
        throw new AccessDeniedException("Publisher approval authority is unavailable");
    }
}

@Component
class UnavailableWorkCompletionAuthorization implements WorkCompletionAuthorization {
}