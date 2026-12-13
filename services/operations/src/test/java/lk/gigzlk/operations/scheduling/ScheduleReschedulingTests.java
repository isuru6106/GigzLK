package lk.gigzlk.operations.scheduling;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ScheduleReschedulingTests {

    private static final Instant START = Instant.parse("2026-12-03T03:30:00Z");
    private static final Instant END = START.plusSeconds(3600);
    private static final Instant NEW_START = START.plusSeconds(900);
    private static final String ZONE = "Asia/Colombo";

    @Autowired private ScheduleReschedulingService rescheduling;
    @Autowired private ScheduleCancellationService cancellation;
    @Autowired private ScheduleReschedulingApplicationService defaultApplication;
    @Autowired private WorkScheduleRepository schedules;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;

    private final String assignment = "synthetic-" + UUID.randomUUID();
    private final Authorization authorization = new Authorization();
    private UUID scheduleId;
    private RescheduleScheduleCommand command;

    @BeforeEach
    void setUp() {
        scheduleId = schedules.saveAndFlush(
                lk.gigzlk.operations.scheduling.SyntheticSchedules.create(assignment, START, END, ZONE, START)
        ).getId();
        command = newCommand(0);
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM schedule_rescheduling_request WHERE schedule_id = ?", scheduleId);
        jdbc.update("DELETE FROM schedule_cancellation_request WHERE schedule_id = ?", scheduleId);
        jdbc.update("DELETE FROM work_schedule WHERE id = ?", scheduleId);
    }

    @Test
    void savesNewIntervalAndReplaysOriginalResultAfterAnotherUpdate() {
        assertEquals(new ScheduleReschedulingResult(scheduleId, 1), application().reschedule(command));
        assertEquals(NEW_START, schedule().getStartsAt());
        assertEquals(END, schedule().getEndsAt());
        assertEquals(assignment, schedule().getAssignmentId());

        var later = new RescheduleScheduleCommand("supplied", UUID.randomUUID(), scheduleId,
                1, START, END, "UTC");
        assertEquals(new ScheduleReschedulingResult(scheduleId, 2), application().reschedule(later));
        assertEquals("UTC", schedule().getTimeZone());
        authorization.newAllowed = false;
        assertEquals(new ScheduleReschedulingResult(scheduleId, 1), application().reschedule(command));
        assertEquals(2L, schedule().getVersion());
        assertEquals(2, requestCount());
    }

    @Test
    void conflictingRetryChecksAllInputFields() {
        application().reschedule(command);
        UUID key = command.requestId();
        var conflicts = java.util.List.of(
                new RescheduleScheduleCommand("supplied", key, UUID.randomUUID(), 0, NEW_START, END, ZONE),
                new RescheduleScheduleCommand("supplied", key, scheduleId, 1, NEW_START, END, ZONE),
                new RescheduleScheduleCommand("supplied", key, scheduleId, 0, START, END, ZONE),
                new RescheduleScheduleCommand("supplied", key, scheduleId, 0, NEW_START, END.plusSeconds(1), ZONE),
                new RescheduleScheduleCommand("supplied", key, scheduleId, 0, NEW_START, END, "UTC")
        );
        for (var conflict : conflicts) {
            assertThrows(ScheduleReschedulingService.RequestConflictException.class,
                    () -> application().reschedule(conflict));
        }
        assertEquals(1, requestCount());
    }

    @Test
    void identicalIntervalKeepsVersionAndTimestampButStaleVersionFails() {
        var unchanged = new RescheduleScheduleCommand("supplied", UUID.randomUUID(), scheduleId,
                0, START, END, ZONE);
        assertEquals(new ScheduleReschedulingResult(scheduleId, 0), application().reschedule(unchanged));
        assertEquals(START, schedule().getUpdatedAt());
        application().reschedule(command);
        assertThrows(ScheduleReschedulingService.StaleScheduleVersionException.class,
                () -> application().reschedule(newCommand(0)));
        assertEquals(2, requestCount());
    }

    @Test
    void rejectsCancelledSchedulesEvenAtTheCurrentVersion() {
        cancel();
        assertThrows(IllegalStateException.class, () -> application().reschedule(newCommand(1)));
        assertEquals(WorkSchedule.Status.CANCELLED, schedule().getStatus());
        assertEquals(0, requestCount());
    }

    @Test
    void defaultDenialAndPostCommitDisclosureRecovery() {
        assertThrows(AccessDeniedException.class, () -> defaultApplication.reschedule(command));
        assertEquals(0, requestCount());
        authorization.disclosureAllowed = false;
        assertThrows(AccessDeniedException.class, () -> application().reschedule(command));
        assertEquals(NEW_START, schedule().getStartsAt());
        authorization.disclosureAllowed = true;
        authorization.newAllowed = false;
        assertEquals(new ScheduleReschedulingResult(scheduleId, 1), application().reschedule(command));
        authorization.principal = new ScheduleVerifiedPrincipal("other-service", "synthetic-account");
        assertThrows(AccessDeniedException.class, () -> application().reschedule(command));
        authorization.principal = new ScheduleVerifiedPrincipal("synthetic-service", "other-account");
        assertThrows(AccessDeniedException.class, () -> application().reschedule(command));
        assertEquals(1, requestCount());
    }

    @Test
    void failedRetryInsertRollsBackFlushedInterval() {
        assertThrows(DuplicateKeyException.class, () -> rescheduling.reschedule(
                command, () -> { }, ignored -> jdbc.update("""
                        INSERT INTO schedule_rescheduling_request (
                            caller_id, request_id, schedule_id, expected_version,
                            starts_at, ends_at, time_zone, result_version, created_at
                        ) VALUES (?, ?, ?, 0, ?, ?, ?, 0, now())
                        """, command.callerId(), command.requestId(), scheduleId,
                        Timestamp.from(START), Timestamp.from(END), ZONE)
        ));
        assertEquals(START, schedule().getStartsAt());
        assertEquals(0L, schedule().getVersion());
        assertEquals(0, requestCount());
    }

    @Test
    void cancellationAndReschedulingCompeteForTheSameVersion() throws Exception {
        try (var workers = Executors.newFixedThreadPool(2)) {
            var cancelled = workers.submit(() -> cancel());
            var rescheduled = workers.submit(() -> application().reschedule(command));
            try {
                assertEquals(1, cancelled.get(10, TimeUnit.SECONDS).version());
                var error = assertThrows(ExecutionException.class, () -> rescheduled.get(10, TimeUnit.SECONDS));
                assertInstanceOf(ScheduleReschedulingService.StaleScheduleVersionException.class, error.getCause());
                assertEquals(WorkSchedule.Status.CANCELLED, schedule().getStatus());
            } catch (ExecutionException error) {
                assertInstanceOf(ScheduleCancellationService.StaleScheduleVersionException.class, error.getCause());
                assertEquals(1, rescheduled.get(10, TimeUnit.SECONDS).version());
                assertEquals(NEW_START, schedule().getStartsAt());
            }
        }
        assertEquals(1L, schedule().getVersion());
    }

    @ParameterizedTest
    @ValueSource(strings = {"request", "replay", "row"})
    void revocationDuringDatabaseWaitDeniesAttempt(String wait) throws Exception {
        boolean replay = wait.equals("replay");
        if (replay) {
            application().reschedule(command);
        }

        try (var worker = Executors.newSingleThreadExecutor();
             var holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try {
                int pid;
                try (var statement = holder.createStatement();
                     var rows = statement.executeQuery("SELECT pg_backend_pid()")) {
                    assertTrue(rows.next());
                    pid = rows.getInt(1);
                }
                String sql = wait.equals("row")
                        ? "SELECT id FROM work_schedule WHERE id = ? FOR UPDATE"
                        : "SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 0))";
                try (var statement = holder.prepareStatement(sql)) {
                    String scope = authorization.principal.callerScope();
                    String key = "schedule-rescheduling:" + scope.length() + ":" + scope
                            + ":" + command.requestId();
                    statement.setObject(1, wait.equals("row") ? scheduleId : key);
                    statement.execute();
                }

                var result = worker.submit(() -> application().reschedule(command));
                awaitBlockedBy(pid);
                authorization.attemptAllowed = false;
                holder.rollback();
                var error = assertThrows(ExecutionException.class,
                        () -> result.get(10, TimeUnit.SECONDS));
                assertInstanceOf(AccessDeniedException.class, error.getCause());
            } finally {
                holder.rollback();
            }
        }
        assertEquals(replay ? 1 : 0, requestCount());
        assertEquals(replay ? 1L : 0L, schedule().getVersion());
    }

    private void awaitBlockedBy(int pid) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            if (Boolean.TRUE.equals(jdbc.queryForObject("""
                    SELECT EXISTS (
                        SELECT 1 FROM pg_stat_activity
                        WHERE ? = ANY(pg_blocking_pids(pid))
                    )
                    """, Boolean.class, pid))) {
                return;
            }
            Thread.sleep(20);
        }
        fail("PostgreSQL did not report the expected lock wait");
    }

    private ScheduleCancellationResult cancel() {
        return cancellation.cancel(new CancelScheduleCommand("synthetic", UUID.randomUUID(), scheduleId, 0),
                () -> { }, ignored -> { });
    }

    private WorkSchedule schedule() {
        return schedules.findById(scheduleId).orElseThrow();
    }

    private int requestCount() {
        return jdbc.queryForObject(
                "SELECT count(*) FROM schedule_rescheduling_request WHERE schedule_id = ?",
                Integer.class, scheduleId
        );
    }

    private RescheduleScheduleCommand newCommand(long version) {
        return new RescheduleScheduleCommand("supplied", UUID.randomUUID(), scheduleId,
                version, NEW_START, END, ZONE);
    }

    private ScheduleReschedulingApplicationService application() {
        return new ScheduleReschedulingApplicationService(authorization, rescheduling);
    }

    private final class Authorization implements ScheduleReschedulingAuthorization {
        private ScheduleVerifiedPrincipal principal =
                new ScheduleVerifiedPrincipal("synthetic-service", "synthetic-account");
        private volatile boolean attemptAllowed = true;
        private boolean newAllowed = true;
        private boolean disclosureAllowed = true;

        @Override
        public ScheduleVerifiedPrincipal verifyPrincipal(RescheduleScheduleCommand attempt) {
            return principal;
        }

        @Override
        public void requireAuthorizedAttempt(RescheduleScheduleCommand attempt) {
            assertEquals(principal.callerScope(), attempt.callerId());
            if (!attemptAllowed) {
                throw new AccessDeniedException("Synthetic revocation");
            }
        }

        @Override
        public void requireNewRescheduling(RescheduleScheduleCommand attempt, String assignmentId) {
            assertEquals(assignment, assignmentId);
            if (!newAllowed) {
                throw new AccessDeniedException("Synthetic rescheduling denial");
            }
        }

        @Override
        public void requireResultDisclosure(RescheduleScheduleCommand attempt, ScheduleReschedulingResult result) {
            assertEquals(attempt.scheduleId(), result.scheduleId());
            if (!disclosureAllowed) {
                throw new AccessDeniedException("Synthetic disclosure denial");
            }
        }
    }
}