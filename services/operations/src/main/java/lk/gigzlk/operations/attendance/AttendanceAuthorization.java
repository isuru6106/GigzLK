package lk.gigzlk.operations.attendance;

import java.util.UUID;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import lk.gigzlk.operations.scheduling.WorkSchedule;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

public interface AttendanceAuthorization {

    /** Verify the calling service and delegated worker for this exact attempt. */
    default ScheduleVerifiedPrincipal verifyAttempt(UUID scheduleId, AttendanceAction action) {
        throw new AccessDeniedException("Attendance attempt authorization is unavailable");
    }

    /** Require explicit permission for the operation and locked schedule binding. */
    default void requireAuthorizedAction(
            ScheduleVerifiedPrincipal principal, AttendanceAction action,
            UUID scheduleId, String assignmentId, long scheduleVersion, WorkSchedule.Status status
    ) {
        throw new AccessDeniedException("Attendance action authorization is unavailable");
    }
}

@Component
class UnavailableAttendanceAuthorization implements AttendanceAuthorization {
}