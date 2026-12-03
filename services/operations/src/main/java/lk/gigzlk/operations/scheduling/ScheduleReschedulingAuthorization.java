package lk.gigzlk.operations.scheduling;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

/**
 * Isolated rescheduling port. Implementations must independently verify the
 * service and delegated account for this operation and exact schedule.
 */
public interface ScheduleReschedulingAuthorization {

    /** The command's callerId carries no authentication proof. */
    default ScheduleVerifiedPrincipal verifyPrincipal(RescheduleScheduleCommand command) {
        throw new AccessDeniedException("Rescheduling principal verification is unavailable");
    }

    /** Check current authority before looking up a request or schedule. */
    default void requireAuthorizedAttempt(RescheduleScheduleCommand command) {
        throw new AccessDeniedException("Rescheduling attempt authorization is unavailable");
    }

    /** Validate explicit rescheduling permission and lifecycle for the locked resource. */
    default void requireNewRescheduling(RescheduleScheduleCommand command, String assignmentId) {
        throw new AccessDeniedException("New rescheduling authorization is unavailable");
    }

    /** Resolve the actual result resource and validate current disclosure permission. */
    default void requireResultDisclosure(
            RescheduleScheduleCommand command, ScheduleReschedulingResult result
    ) {
        throw new AccessDeniedException("Rescheduling result authorization is unavailable");
    }
}

@Component
class UnavailableScheduleReschedulingAuthorization implements ScheduleReschedulingAuthorization {
}