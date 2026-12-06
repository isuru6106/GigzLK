package lk.gigzlk.operations.scheduling;

import java.time.Clock;
import java.util.List;
import java.util.Objects;
import org.springframework.security.access.AccessDeniedException;

/**
 * Explicit composition only, not a Spring bean. The runtime unavailable adapter
 * remains installed. Permission inputs in this milestone are synthetic tests.
 * Final disclosure is point-in-time listing authority, never mutation authority.
 */
public final class ParticipantScheduleReadPolicy implements ScheduleReadPolicy {
    public static final String READ_SCHEDULES = "READ_SCHEDULES";
    private final ScheduleReadPermissions permissions;
    private final Clock clock;

    public ParticipantScheduleReadPolicy(ScheduleReadPermissions permissions, Clock clock) {
        this.permissions = Objects.requireNonNull(permissions);
        this.clock = Objects.requireNonNull(clock);
    }

    @Override public void requireQuery(Context context, ScheduleListQuery query) {
        requireCurrent(context, query);
    }

    @Override public void requireDisclosure(Context context, ScheduleListQuery query, List<ScheduleSummary> results) {
        requireCurrent(context, query);
        if (results == null) throw concealed();
        for (var row : results) {
            if (row == null || row.id() == null || !query.assignmentId().equals(row.assignmentId())) throw concealed();
        }
        requireSession(context); // Permission resolution may itself take time.
    }

    private void requireCurrent(Context context, ScheduleListQuery query) {
        if (context == null || query == null || context.principal() == null
                || context.assignment() == null) throw concealed();
        requireSession(context);
        var assignment = context.assignment();
        var account = context.session().accountId();
        if (assignment.assignmentId() == null || !assignment.assignmentId().toString().equals(query.assignmentId())
                || assignment.contractId() == null || assignment.workerAccountId() == null
                || assignment.publisherAccountId() == null
                || assignment.workerAccountId().equals(assignment.publisherAccountId())
                || !"CONTRACT_ACCEPTED".equals(assignment.state())
                || assignment.revision() < 1 || assignment.acceptedContractRevision() < 1
                || assignment.checkedAt() == null || assignment.checkedAt().isAfter(clock.instant())
                || !(account.equals(assignment.workerAccountId()) || account.equals(assignment.publisherAccountId())))
            throw concealed();
        if (!permissions.allows(context, assignment.assignmentId(), READ_SCHEDULES)) throw concealed();
        requireSession(context);
    }

    private void requireSession(Context context) {
        var session = context.session();
        var now = clock.instant();
        if (session == null || session.accountId() == null || session.sessionId() == null
                || !session.accountId().toString().equals(context.principal().accountIdentity())
                || session.sessionExpiresAt() == null || !session.sessionExpiresAt().isAfter(now)
                || session.checkedAt() == null || session.checkedAt().isAfter(now))
            throw new AccessDeniedException("Schedule session context is invalid or unavailable");
    }

    private static SchedulesNotFoundException concealed() { return new SchedulesNotFoundException(); }
}
