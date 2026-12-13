package lk.gigzlk.operations.scheduling;

import java.sql.Timestamp;
import java.time.OffsetDateTime;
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
class ScheduleReschedulingService {

    private final ScheduleWorkerAuthority workers;
    private final EntityManager entityManager;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    ScheduleReschedulingService(
            EntityManager entityManager,
            JdbcTemplate jdbc,
            PlatformTransactionManager transactionManager,
            ScheduleWorkerAuthority workers
    ) {
        this.workers = workers;
        this.entityManager = entityManager;
        this.jdbc = jdbc;
        transaction = new TransactionTemplate(transactionManager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout(30);
    }

    ScheduleReschedulingResult reschedule(
            RescheduleScheduleCommand command,
            Runnable revalidateAttempt,
            Consumer<String> authorizeNewRescheduling
    ) {
        return Objects.requireNonNull(transaction.execute(status ->
                rescheduleWithinTransaction(command, revalidateAttempt, authorizeNewRescheduling)));
    }

    private ScheduleReschedulingResult rescheduleWithinTransaction(
            RescheduleScheduleCommand command,
            Runnable revalidateAttempt,
            Consumer<String> authorizeNewRescheduling
    ) {
        String lockKey = "schedule-rescheduling:" + command.callerId().length()
                + ":" + command.callerId() + ":" + command.requestId();
        jdbc.query(
                "SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 0))",
                rows -> { },
                lockKey
        );
        revalidateAttempt.run();

        var existing = jdbc.query(
                """
                SELECT schedule_id, expected_version, starts_at, ends_at, time_zone, result_version
                FROM schedule_rescheduling_request
                WHERE caller_id = ? AND request_id = ?
                """,
                (rows, rowNumber) -> new StoredRequest(
                        rows.getObject("schedule_id", UUID.class),
                        rows.getLong("expected_version"),
                        rows.getObject("starts_at", OffsetDateTime.class).toInstant(),
                        rows.getObject("ends_at", OffsetDateTime.class).toInstant(),
                        rows.getString("time_zone"),
                        rows.getLong("result_version")
                ),
                command.callerId(),
                command.requestId()
        );
        if (!existing.isEmpty()) {
            StoredRequest stored = existing.getFirst();
            if (!stored.scheduleId().equals(command.scheduleId())
                    || stored.expectedVersion() != command.expectedVersion()
                    || !stored.startsAt().equals(command.startsAt())
                    || !stored.endsAt().equals(command.endsAt())
                    || !stored.timeZone().equals(command.timeZone())) {
                throw new RequestConflictException();
            }
            return new ScheduleReschedulingResult(stored.scheduleId(), stored.resultVersion());
        }

        WorkSchedule schedule = entityManager.find(
                WorkSchedule.class, command.scheduleId(), LockModeType.PESSIMISTIC_WRITE
        );
        revalidateAttempt.run();
        if (schedule == null) {
            throw new ScheduleNotFoundException();
        }

        authorizeNewRescheduling.accept(schedule.getAssignmentId());
        if (schedule.getVersion() != command.expectedVersion()) {
            throw new StaleScheduleVersionException();
        }

        UUID worker = Objects.requireNonNull(schedule.getWorkerId(), "Legacy worker binding requires verification");
        WorkerIntervals.lock(jdbc, worker);
        revalidateAttempt.run();
        authorizeNewRescheduling.accept(schedule.getAssignmentId());
        if (!worker.equals(workers.worker(schedule.getAssignmentId()))) {
            throw new org.springframework.security.access.AccessDeniedException("Worker binding changed");
        }
        WorkerIntervals.requireAvailable(jdbc, worker, command.startsAt(), command.endsAt(), schedule.getId());
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        schedule.reschedule(command.startsAt(), command.endsAt(), command.timeZone(), now);
        entityManager.flush();

        long resultVersion = schedule.getVersion();
        jdbc.update(
                """
                INSERT INTO schedule_rescheduling_request (
                    caller_id, request_id, schedule_id, expected_version,
                    starts_at, ends_at, time_zone, result_version, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                command.callerId(), command.requestId(), command.scheduleId(),
                command.expectedVersion(), Timestamp.from(command.startsAt()),
                Timestamp.from(command.endsAt()), command.timeZone(), resultVersion, Timestamp.from(now)
        );
        return new ScheduleReschedulingResult(schedule.getId(), resultVersion);
    }

    private record StoredRequest(
            UUID scheduleId, long expectedVersion, Instant startsAt, Instant endsAt,
            String timeZone, long resultVersion
    ) {
    }

    static final class RequestConflictException extends RuntimeException {
        RequestConflictException() {
            super("Request ID was already used with different rescheduling details");
        }
    }

    static final class ScheduleNotFoundException extends RuntimeException {
        ScheduleNotFoundException() {
            super("Schedule was not found");
        }
    }

    static final class StaleScheduleVersionException extends RuntimeException {
        StaleScheduleVersionException() {
            super("Schedule version does not match the rescheduling request");
        }
    }
}
