package lk.gigzlk.operations.attendance;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

@Service
public class AttendanceHistoryService {

    private static final int MAX_RESULTS = 100;

    private final JdbcTemplate jdbc;
    private final AttendanceHistoryAuthorization authorization;

    public AttendanceHistoryService(JdbcTemplate jdbc, AttendanceHistoryAuthorization authorization) {
        this.jdbc = jdbc;
        this.authorization = authorization;
    }

    public List<AttendanceHistoryEntry> list(AttendanceHistoryQuery query) {
        Objects.requireNonNull(query, "query is required");
        ScheduleVerifiedPrincipal principal = requirePrincipal(query);
        List<AttendanceHistoryEntry> entries = List.copyOf(jdbc.query(
                """
                SELECT a.schedule_id, a.checked_in_at, a.checked_out_at
                FROM schedule_attendance a
                JOIN work_schedule s ON s.id = a.schedule_id
                WHERE s.assignment_id = ? AND a.worker_identity = ?
                  AND a.checked_in_at >= ? AND a.checked_in_at < ?
                ORDER BY a.checked_in_at, a.schedule_id
                LIMIT ?
                """,
                (rows, number) -> {
                    OffsetDateTime checkedOutAt = rows.getObject("checked_out_at", OffsetDateTime.class);
                    return new AttendanceHistoryEntry(
                            rows.getObject("schedule_id", UUID.class),
                            rows.getObject("checked_in_at", OffsetDateTime.class).toInstant(),
                            checkedOutAt == null ? null : checkedOutAt.toInstant()
                    );
                },
                query.assignmentId(), principal.accountIdentity(), query.from().atOffset(ZoneOffset.UTC),
                query.until().atOffset(ZoneOffset.UTC), MAX_RESULTS + 1
        ));
        if (!principal.equals(requirePrincipal(query))) {
            throw new AccessDeniedException("Attendance history principal changed during the query");
        }
        authorization.requireAuthorizedDisclosure(principal, query, entries);
        if (entries.size() > MAX_RESULTS) {
            throw new WindowTooLargeException();
        }
        return entries;
    }

    private ScheduleVerifiedPrincipal requirePrincipal(AttendanceHistoryQuery query) {
        ScheduleVerifiedPrincipal principal = authorization.requireAuthorizedQuery(query);
        if (principal == null) {
            throw new AccessDeniedException("Attendance history principal verification is unavailable");
        }
        return principal;
    }

    public static final class WindowTooLargeException extends RuntimeException {
        public WindowTooLargeException() {
            super("Narrow the attendance history query window");
        }
    }
}