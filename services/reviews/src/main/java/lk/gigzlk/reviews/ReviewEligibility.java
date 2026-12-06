package lk.gigzlk.reviews;

import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;

/** Port only: UUID arguments do not prove participant binding or post-work eligibility. */
public interface ReviewEligibility {
    default void requireEligible(UUID assignmentId, UUID reviewerAccountId, UUID revieweeAccountId) {
        throw new AccessDeniedException("Review eligibility authority unavailable");
    }
}
