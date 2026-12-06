package lk.gigzlk.reviews;

import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;

/** Future request-bound authority; these methods are not configured permission grants. */
public interface ReviewAuthorization {
    default void requireRead(UUID recordId) {
        throw new AccessDeniedException("Review authority unavailable");
    }
    default void requireDisclosure(UUID recordId) {
        throw new AccessDeniedException("Review disclosure authority unavailable");
    }
}
