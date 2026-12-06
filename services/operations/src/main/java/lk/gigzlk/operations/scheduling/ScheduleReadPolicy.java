package lk.gigzlk.operations.scheduling;

import java.util.List;
import lk.gigzlk.operations.authority.AssignmentContextClient.Assignment;
import lk.gigzlk.operations.authority.AuthSessionClient.Session;
import org.springframework.security.access.AccessDeniedException;

/** Membership and session validity are prerequisites, not a grant of read permission. */
public interface ScheduleReadPolicy {
    default void requireQuery(Context context, ScheduleListQuery query) {
        throw new AccessDeniedException("Schedule read policy unavailable");
    }

    /** Reauthorize current read permission and actual results; do not rely on the earlier query grant. */
    default void requireDisclosure(Context context, ScheduleListQuery query, List<ScheduleSummary> results) {
        throw new AccessDeniedException("Schedule disclosure policy unavailable");
    }

    /** Point-in-time context, without bearer credentials. Not proof of atomic authorization. */
    record Context(ScheduleVerifiedPrincipal principal, Session session, Assignment assignment) {}
}
