package lk.gigzlk.operations.attendance;

import java.util.List;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

public interface AttendanceHistoryAuthorization {

    /** Verify the calling service and delegated worker, and authorize the exact assignment query. */
    default ScheduleVerifiedPrincipal requireAuthorizedQuery(AttendanceHistoryQuery query) {
        throw new AccessDeniedException("Attendance history query authorization is unavailable");
    }

    /** Verify current authority to disclose these actual results, including an empty result. */
    default void requireAuthorizedDisclosure(
            ScheduleVerifiedPrincipal principal, AttendanceHistoryQuery query, List<AttendanceHistoryEntry> entries
    ) {
        throw new AccessDeniedException("Attendance history disclosure authorization is unavailable");
    }
}

@Component
class UnavailableAttendanceHistoryAuthorization implements AttendanceHistoryAuthorization {
}