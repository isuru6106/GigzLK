package lk.gigzlk.operations.scheduling;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

/**
 * Isolated cancellation port. Implementations must independently verify the
 * service and delegated account for this operation and exact schedule.
 */
public interface ScheduleCancellationAuthorization {

    /** The command's callerId carries no authentication proof. */
    default ScheduleVerifiedPrincipal verifyPrincipal(CancelScheduleCommand command) {
        throw new AccessDeniedException("Cancellation principal verification is unavailable");
    }

    /** Check current authority before looking up a request or schedule. */
    default void requireAuthorizedAttempt(CancelScheduleCommand command) {
        throw new AccessDeniedException("Cancellation attempt authorization is unavailable");
    }

    /** Validate explicit cancellation permission and lifecycle for the locked resource. */
    default void requireNewCancellation(CancelScheduleCommand command, String assignmentId) {
        throw new AccessDeniedException("New cancellation authorization is unavailable");
    }

    /** Resolve the actual result resource and validate current disclosure permission. */
    default void requireResultDisclosure(
            CancelScheduleCommand command, ScheduleCancellationResult result
    ) {
        throw new AccessDeniedException("Cancellation result authorization is unavailable");
    }
}

@Component
class UnavailableScheduleCancellationAuthorization implements ScheduleCancellationAuthorization {
}