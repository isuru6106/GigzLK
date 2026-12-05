package lk.gigzlk.operations.attendance;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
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
    private final AttendanceEvidenceAuthorization evidenceAuthorization;
    private final TransactionTemplate transaction;

    public AttendanceService(
            JdbcTemplate jdbc, AttendanceAuthorization authorization,
            AttendanceEvidenceAuthorization evidenceAuthorization, PlatformTransactionManager transactionManager
    ) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.evidenceAuthorization = evidenceAuthorization;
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

    /** Records a transition and its proof use in the same transaction. */
    public Instant recordWithEvidence(AttendanceEvidenceCommand command) {
        Objects.requireNonNull(command, "command is required");
        UUID scheduleId = command.scheduleId();
        AttendanceAction action = command.action();
        ScheduleVerifiedPrincipal principal = verifyAttempt(scheduleId, action);
        return Objects.requireNonNull(transaction.execute(status -> {
            jdbc.query(
                    "SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 0))",
                    rows -> { },
                    "attendance-evidence:" + command.issuer() + ":" + command.proofId()
            );
            requireSamePrincipal(scheduleId, action, principal);
            ScheduleBinding schedule = lockAndAuthorize(scheduleId, action, principal);
            var receipts = jdbc.query(
                    """
                    SELECT schedule_id, worker_identity, schedule_version, action, payload_digest, recorded_at
                    FROM attendance_evidence_consumption
                    WHERE issuer = ? AND proof_id = ?
                    """,
                    (rows, number) -> new ConsumedEvidence(
                            rows.getObject("schedule_id", UUID.class), rows.getString("worker_identity"),
                            rows.getLong("schedule_version"), AttendanceAction.valueOf(rows.getString("action")),
                            rows.getString("payload_digest"), rows.getObject("recorded_at", OffsetDateTime.class)
                    ),
                    command.issuer(), command.proofId()
            );
            if (!receipts.isEmpty()) {
                ConsumedEvidence receipt = receipts.getFirst();
                if (!receipt.matches(command, principal.accountIdentity())) {
                    throw new EvidenceConflictException();
                }
                evidenceAuthorization.requireAuthorizedRecovery(principal, command, schedule.assignmentId());
                return receipt.recordedAt().toInstant();
            }

            if (schedule.version() != command.scheduleVersion()) {
                throw new IllegalStateException("Attendance evidence requires the current schedule version");
            }
            evidenceAuthorization.requireFreshProof(principal, command, schedule.assignmentId());
            Instant recordedAt = recordTransition(scheduleId, action, principal.accountIdentity(), schedule, true);
            jdbc.update(
                    """
                    INSERT INTO attendance_evidence_consumption (
                        issuer, proof_id, schedule_id, worker_identity, schedule_version, action, payload_digest,
                        recorded_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    command.issuer(), command.proofId(), scheduleId, principal.accountIdentity(), schedule.version(),
                    action.name(), command.payloadDigest(), recordedAt.atOffset(ZoneOffset.UTC)
            );
            return recordedAt;
        }));
    }

    private Instant recordLocked(UUID scheduleId, AttendanceAction action, ScheduleVerifiedPrincipal principal) {
        ScheduleBinding schedule = lockAndAuthorize(scheduleId, action, principal);
        return recordTransition(scheduleId, action, principal.accountIdentity(), schedule, false);
    }

    private ScheduleBinding lockAndAuthorize(
            UUID scheduleId, AttendanceAction action, ScheduleVerifiedPrincipal principal
    ) {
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

        requireSamePrincipal(scheduleId, action, principal);
        if (schedules.isEmpty()) {
            throw new AccessDeniedException("Attendance schedule is unavailable");
        }

        ScheduleBinding schedule = schedules.getFirst();
        authorization.requireAuthorizedAction(principal, action, scheduleId,
                schedule.assignmentId(), schedule.version(), schedule.status());
        return schedule;
    }

    private Instant recordTransition(
            UUID scheduleId, AttendanceAction action, String worker, ScheduleBinding schedule, boolean freshProof
    ) {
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
                return replayTransition(records.getFirst().checkedInAt(), freshProof);
            }
            if (schedule.status() != WorkSchedule.Status.SCHEDULED) {
                throw new IllegalStateException("Check-in requires a scheduled interval");
            }
            OffsetDateTime recordedAt = jdbc.queryForObject(
                    """
                    INSERT INTO schedule_attendance (schedule_id, worker_identity, checked_in_at)
                    VALUES (?, ?, clock_timestamp())
                    RETURNING checked_in_at
                    """,
                    OffsetDateTime.class, scheduleId, worker
            );
            return appendEvent(scheduleId, worker, action, schedule.version(), recordedAt);
        }

        if (records.isEmpty()) {
            throw new IllegalStateException("Check-out requires an existing check-in");
        }
        OffsetDateTime checkedOutAt = records.getFirst().checkedOutAt();
        if (checkedOutAt != null) {
            return replayTransition(checkedOutAt, freshProof);
        }
        OffsetDateTime recordedAt = jdbc.queryForObject(
                """
                UPDATE schedule_attendance
                SET checked_out_at = GREATEST(clock_timestamp(), checked_in_at)
                WHERE schedule_id = ? AND worker_identity = ?
                RETURNING checked_out_at
                """,
                OffsetDateTime.class, scheduleId, worker
        );
        return appendEvent(scheduleId, worker, action, schedule.version(), recordedAt);
    }

    private Instant appendEvent(
            UUID scheduleId, String worker, AttendanceAction action, long scheduleVersion, OffsetDateTime occurredAt
    ) {
        Objects.requireNonNull(occurredAt, "Attendance transition did not return a timestamp");
        jdbc.update(
                """
                INSERT INTO attendance_outbox (event_id, schedule_id, worker_identity, action, schedule_version, occurred_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                UUID.randomUUID(), scheduleId, worker, action.name(), scheduleVersion, occurredAt
        );
        return occurredAt.toInstant();
    }
    private static Instant replayTransition(OffsetDateTime timestamp, boolean freshProof) {
        if (freshProof) {
            throw new IllegalStateException("Attendance transition already recorded without this proof");
        }
        return timestamp.toInstant();
    }

    private void requireSamePrincipal(UUID scheduleId, AttendanceAction action, ScheduleVerifiedPrincipal principal) {
        if (!principal.equals(verifyAttempt(scheduleId, action))) {
            throw new AccessDeniedException("Attendance principal changed during the operation");
        }
    }

    private record ConsumedEvidence(
            UUID scheduleId, String worker, long scheduleVersion,
            AttendanceAction action, String payloadDigest, OffsetDateTime recordedAt
    ) {
        boolean matches(AttendanceEvidenceCommand command, String verifiedWorker) {
            return scheduleId.equals(command.scheduleId()) && worker.equals(verifiedWorker)
                    && scheduleVersion == command.scheduleVersion() && action == command.action()
                    && payloadDigest.equals(command.payloadDigest());
        }
    }

    public static final class EvidenceConflictException extends RuntimeException {
        public EvidenceConflictException() {
            super("Attendance proof was already consumed for different details");
        }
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