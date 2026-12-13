package lk.gigzlk.operations.scheduling;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ScheduleCreationService {

    private final ScheduleWorkerAuthority workers;
    private final WorkScheduleRepository schedules;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    public ScheduleCreationService(
            WorkScheduleRepository schedules,
            JdbcTemplate jdbc,
            PlatformTransactionManager transactionManager,
            ScheduleWorkerAuthority workers
    ) {
        this.workers = workers;
        this.schedules = schedules;
        this.jdbc = jdbc;

        this.transaction = new TransactionTemplate(transactionManager);
        this.transaction.setPropagationBehavior(
                TransactionDefinition.PROPAGATION_REQUIRES_NEW
        );
        this.transaction.setIsolationLevel(
                TransactionDefinition.ISOLATION_READ_COMMITTED
        );
        this.transaction.setTimeout(30);
    }

    /**
     * Internal persistence operation.
     * The caller must be authenticated and authorized before live use.
     * Returns the original schedule ID on an identical retry.
     */
    public UUID create(CreateScheduleCommand command) {
    // Internal persistence primitive for isolated tests.
    return create(command, () -> { }, () -> { });
}



UUID create(
        CreateScheduleCommand command,
        Runnable revalidateAuthorization,
        Runnable authorizeNewCreation
) {
    Objects.requireNonNull(command, "command is required");
    Objects.requireNonNull(
            revalidateAuthorization,
            "revalidateAuthorization is required"
    );
    Objects.requireNonNull(
            authorizeNewCreation,
            "authorizeNewCreation is required"
    );

    return Objects.requireNonNull(
            transaction.execute(status ->
                    createWithinTransaction(
                            command,
                            revalidateAuthorization,
                            authorizeNewCreation
                    )
            )
    );
}

    private UUID createWithinTransaction(
        CreateScheduleCommand command,
        Runnable revalidateAuthorization,
        Runnable authorizeNewCreation){
        String fingerprint = ScheduleCreationFingerprint.calculate(command);

        // Length prefix prevents ambiguous caller/request combinations.
        String lockKey = command.callerId().length()
                + ":" + command.callerId()
                + ":" + command.requestId();

        // Released automatically when this transaction ends.
        // Hash collisions only serialize unrelated requests.
        jdbc.query(
                """
                SELECT pg_advisory_xact_lock(
                    hashtextextended(CAST(? AS text), 0)
                )
                """,
                resultSet -> {
                    // The function returns void; no result value is needed.
                },
                lockKey
        );
        // Recheck after any database lock wait, before lookup or mutation.
        revalidateAuthorization.run();
        List<StoredRequest> existing = jdbc.query(
                """
                SELECT request_fingerprint, schedule_id
                FROM schedule_creation_request
                WHERE caller_id = ? AND request_id = ?
                """,
                (resultSet, rowNumber) -> new StoredRequest(
                        resultSet.getString("request_fingerprint"),
                        resultSet.getObject("schedule_id", UUID.class)
                ),
                command.callerId(),
                command.requestId()
        );

        if (!existing.isEmpty()) {
            StoredRequest stored = existing.getFirst();

            if (!stored.fingerprint().equals(fingerprint)) {
                throw new RequestConflictException();
            }

            return stored.scheduleId();
        }

        // Saved identical requests have already returned above.
        // Only a new creation must satisfy current creation prerequisites.
        authorizeNewCreation.run();

        UUID worker = Objects.requireNonNull(workers.worker(command.assignmentId()));
        WorkerIntervals.bindAssignment(jdbc, command.assignmentId(), worker);
        revalidateAuthorization.run();
        WorkerIntervals.lock(jdbc, worker);
        revalidateAuthorization.run();
        authorizeNewCreation.run();
        if (!worker.equals(workers.worker(command.assignmentId()))) {
            throw new org.springframework.security.access.AccessDeniedException("Worker binding changed");
        }
        WorkerIntervals.requireAvailable(jdbc, worker, command.startsAt(), command.endsAt(), null);
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);

        WorkSchedule schedule = WorkSchedule.createBound(
                command.assignmentId(),
                command.startsAt(),
                command.endsAt(),
                command.timeZone(),
                now, worker
        );

        schedules.saveAndFlush(schedule);

        jdbc.update(
                """
                INSERT INTO schedule_creation_request (
                    caller_id,
                    request_id,
                    request_fingerprint,
                    schedule_id,
                    created_at
                )
                VALUES (?, ?, ?, ?, ?)
                """,
                command.callerId(),
                command.requestId(),
                fingerprint,
                schedule.getId(),
                Timestamp.from(now)
        );

        return schedule.getId();
    }

    private record StoredRequest(String fingerprint, UUID scheduleId) {
    }

    public static final class RequestConflictException
            extends RuntimeException {

        public RequestConflictException() {
            super("Request ID was already used with different schedule details");
        }
    }
}
