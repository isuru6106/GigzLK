package lk.gigzlk.operations.completion;

import java.util.Optional;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

public interface ApprovedCompletionAuthorization {
    /** Verify the service and delegated account and authorize this exact lookup. */
    default ScheduleVerifiedPrincipal requireAuthorizedLookup(ApprovedCompletionQuery query) {
        throw new AccessDeniedException("Completion lookup authorization is unavailable");
    }

    /** Authorize disclosure of the actual outcome, including an empty result. */
    default void requireAuthorizedDisclosure(
            ScheduleVerifiedPrincipal principal, ApprovedCompletionQuery query, Optional<ApprovedCompletion> result
    ) {
        throw new AccessDeniedException("Completion disclosure authorization is unavailable");
    }
}

@Component
class UnavailableApprovedCompletionAuthorization implements ApprovedCompletionAuthorization {
}