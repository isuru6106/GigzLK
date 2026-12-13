package lk.gigzlk.operations.scheduling;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class ScheduleCancellationService {

    private final EntityManager entityManager;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    ScheduleCancellationService(
            EntityManager entityManager,
            JdbcTemplate jdbc,
            PlatformTransactionManager transactionManager
    ) {
        this.entityManager = entityManager;
        this.jdbc = jdbc;
        transaction = new TransactionTemplate(transactionManager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout(30);
    }

    ScheduleCancellationResult cancel(
            CancelScheduleCommand command,
            Runnable revalidateAttempt,
            Consumer<String> authorizeNewCancellation
    ) {
        return Objects.requireNonNull(transaction.execute(status ->
                cancelWithinTransaction(command, revalidateAttempt, authorizeNewCancellation)));
    }

    private ScheduleCancellationResult cancelWithinTransaction(
            CancelScheduleCommand command,
            Runnable revalidateAttempt,
            Consumer<String> authorizeNewCancellation
    ) {
        String lockKey = "schedule-cancellation:" + command.callerId().length()
                + ":" + command.callerId() + ":" + command.requestId();
        jdbc.query(
                "SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 0))",
                rows -> { },
                lockKey
        );
        revalidateAttempt.run();

        var existing = jdbc.query(
                """
                SELECT schedule_id, expected_version, result_version
                FROM schedule_cancellation_request
                WHERE caller_id = ? AND request_id = ?
                """,
                (rows, rowNumber) -> new StoredRequest(
                        rows.getObject("schedule_id", UUID.class),
                        rows.getLong("expected_version"),
                        rows.getLong("result_version")
                ),
                command.callerId(),
                command.requestId()
        );
        if (!existing.isEmpty()) {
            StoredRequest stored = existing.getFirst();
            if (!stored.scheduleId().equals(command.scheduleId())
                    || stored.expectedVersion() != command.expectedVersion()) {
                throw new RequestConflictException();
            }
            return new ScheduleCancellationResult(stored.scheduleId(), stored.resultVersion());
        }

        WorkSchedule schedule = entityManager.find(
                WorkSchedule.class, command.scheduleId(), LockModeType.PESSIMISTIC_WRITE
        );
        revalidateAttempt.run();
        if (schedule == null) {
            throw new ScheduleNotFoundException();
        }

        WorkerIntervals.lock(jdbc, schedule.getWorkerId());
        revalidateAttempt.run();
        authorizeNewCancellation.accept(schedule.getAssignmentId());
        if (schedule.getVersion() != command.expectedVersion()) {
            throw new StaleScheduleVersionException();
        }

        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        if (schedule.getStatus() == WorkSchedule.Status.SCHEDULED) {
            Instant updatedAt = schedule.getUpdatedAt();
            schedule.cancel(now.isBefore(updatedAt) ? updatedAt : now);
            entityManager.flush();
        }

        long resultVersion = schedule.getVersion();
        jdbc.update(
                """
                INSERT INTO schedule_cancellation_request (
                    caller_id, request_id, schedule_id, expected_version, result_version, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                command.callerId(), command.requestId(), command.scheduleId(),
                command.expectedVersion(), resultVersion, Timestamp.from(now)
        );
        return new ScheduleCancellationResult(schedule.getId(), resultVersion);
    }

    private record StoredRequest(UUID scheduleId, long expectedVersion, long resultVersion) {
    }

    static final class RequestConflictException extends RuntimeException {
        RequestConflictException() {
            super("Request ID was already used with different cancellation details");
        }
    }

    static final class ScheduleNotFoundException extends RuntimeException {
        ScheduleNotFoundException() {
            super("Schedule was not found");
        }
    }

    static final class StaleScheduleVersionException extends RuntimeException {
        StaleScheduleVersionException() {
            super("Schedule version does not match the cancellation request");
        }
    }
}
