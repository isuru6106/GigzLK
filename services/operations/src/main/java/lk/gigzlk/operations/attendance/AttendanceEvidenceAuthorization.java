package lk.gigzlk.operations.attendance;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

public interface AttendanceEvidenceAuthorization {

    /**
     * Independently verify proof authenticity, freshness, audience, digest, and
     * the worker, assignment, schedule version, and action binding.
     */
    default void requireFreshProof(
            ScheduleVerifiedPrincipal principal, AttendanceEvidenceCommand command, String assignmentId
    ) {
        throw new AccessDeniedException("Attendance evidence verification is unavailable");
    }

    /** Authorize recovery of this exact committed proof result under current policy. */
    default void requireAuthorizedRecovery(
            ScheduleVerifiedPrincipal principal, AttendanceEvidenceCommand command, String assignmentId
    ) {
        throw new AccessDeniedException("Attendance evidence recovery is unavailable");
    }
}

@Component
class UnavailableAttendanceEvidenceAuthorization implements AttendanceEvidenceAuthorization {
}