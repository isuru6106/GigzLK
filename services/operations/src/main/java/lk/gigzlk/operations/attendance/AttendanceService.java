package lk.gigzlk.operations.attendance;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.UUID;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import lk.gigzlk.operations.scheduling.WorkSchedule;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AttendanceService {

    private final JdbcTemplate jdbc;
    private final AttendanceAuthorization authorization;
    private final TransactionTemplate transaction;

    public AttendanceService(
            JdbcTemplate jdbc, AttendanceAuthorization authorization,
            PlatformTransactionManager transactionManager
    ) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        transaction = new TransactionTemplate(transactionManager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout(30);
    }

    /** Return the timestamp recorded for this action, including on an identical retry. */
    public Instant record(UUID scheduleId, AttendanceAction action) {
        Objects.requireNonNull(scheduleId, "scheduleId is required");
        Objects.requireNonNull(action, "action is required");
        ScheduleVerifiedPrincipal principal = verifyAttempt(scheduleId, action);
        return Objects.requireNonNull(transaction.execute(status -> recordLocked(scheduleId, action, principal)));
    }

    private Instant recordLocked(UUID scheduleId, AttendanceAction action, ScheduleVerifiedPrincipal principal) {
        var schedules = jdbc.query(
                """
                SELECT assignment_id, version, status
                FROM work_schedule
                WHERE id = ?
                FOR UPDATE
                """,
                (rows, number) -> new ScheduleBinding(rows.getString("assignment_id"),
                        rows.getLong("version"), WorkSchedule.Status.valueOf(rows.getString("status"))),
                scheduleId
        );

        if (!principal.equals(verifyAttempt(scheduleId, action))) {
            throw new AccessDeniedException("Attendance principal changed during the operation");
        }
        if (schedules.isEmpty()) {
            throw new AccessDeniedException("Attendance schedule is unavailable");
        }

        ScheduleBinding schedule = schedules.getFirst();
        authorization.requireAuthorizedAction(principal, action, scheduleId,
                schedule.assignmentId(), schedule.version(), schedule.status());
        String worker = principal.accountIdentity();
        var records = jdbc.query(
                """
                SELECT checked_in_at, checked_out_at
                FROM schedule_attendance
                WHERE schedule_id = ? AND worker_identity = ?
                """,
                (rows, number) -> new AttendanceTimes(
                        rows.getObject("checked_in_at", OffsetDateTime.class),
                        rows.getObject("checked_out_at", OffsetDateTime.class)),
                scheduleId, worker
        );

        if (action == AttendanceAction.CHECK_IN) {
            if (!records.isEmpty()) {
                return records.getFirst().checkedInAt().toInstant();
            }
            if (schedule.status() != WorkSchedule.Status.SCHEDULED) {
                throw new IllegalStateException("Check-in requires a scheduled interval");
            }
            return Objects.requireNonNull(jdbc.queryForObject(
                    """
                    INSERT INTO schedule_attendance (schedule_id, worker_identity, checked_in_at)
                    VALUES (?, ?, clock_timestamp())
                    RETURNING checked_in_at
                    """,
                    OffsetDateTime.class, scheduleId, worker
            )).toInstant();
        }

        if (records.isEmpty()) {
            throw new IllegalStateException("Check-out requires an existing check-in");
        }
        OffsetDateTime checkedOutAt = records.getFirst().checkedOutAt();
        if (checkedOutAt != null) {
            return checkedOutAt.toInstant();
        }
        return Objects.requireNonNull(jdbc.queryForObject(
                """
                UPDATE schedule_attendance
                SET checked_out_at = GREATEST(clock_timestamp(), checked_in_at)
                WHERE schedule_id = ? AND worker_identity = ?
                RETURNING checked_out_at
                """,
                OffsetDateTime.class, scheduleId, worker
        )).toInstant();
    }

    private ScheduleVerifiedPrincipal verifyAttempt(UUID scheduleId, AttendanceAction action) {
        ScheduleVerifiedPrincipal principal = authorization.verifyAttempt(scheduleId, action);
        if (principal == null) {
            throw new AccessDeniedException("Attendance principal verification is unavailable");
        }
        return principal;
    }

    private record ScheduleBinding(String assignmentId, long version, WorkSchedule.Status status) {
    }

    private record AttendanceTimes(OffsetDateTime checkedInAt, OffsetDateTime checkedOutAt) {
    }
}