package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ScheduleCancellationTests {

    @Autowired private ScheduleCancellationService cancellation;
    @Autowired private ScheduleCancellationApplicationService defaultApplication;
    @Autowired private WorkScheduleRepository schedules;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;

    private UUID scheduleId;
    private CancelScheduleCommand command;
    private final Authorization authorization = new Authorization();

    @BeforeEach
    void setUp() {
        Instant start = Instant.parse("2026-12-03T03:30:00Z");
        WorkSchedule schedule = lk.gigzlk.operations.scheduling.SyntheticSchedules.create(
                "synthetic-" + UUID.randomUUID(), start, start.plusSeconds(3600),
                "Asia/Colombo", start.minusSeconds(3600)
        );
        scheduleId = schedules.saveAndFlush(schedule).getId();
        command = newCommand(0);
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM schedule_cancellation_request WHERE schedule_id = ?", scheduleId);
        jdbc.update("DELETE FROM work_schedule WHERE id = ?", scheduleId);
    }

    @Test
    void authorizedRetryReturnsSavedResultAndRejectsChangedInputs() {
        var application = application();
        assertEquals(new ScheduleCancellationResult(scheduleId, 1), application.cancel(command));
        authorization.newCancellationAllowed = false;
        var forgedCaller = new CancelScheduleCommand("different", command.requestId(), scheduleId, 0);
        assertEquals(new ScheduleCancellationResult(scheduleId, 1), application.cancel(forgedCaller));
        assertThrows(ScheduleCancellationService.RequestConflictException.class,
                () -> application.cancel(new CancelScheduleCommand(
                        "supplied", command.requestId(), scheduleId, 1)));
        assertThrows(ScheduleCancellationService.RequestConflictException.class,
                () -> application.cancel(new CancelScheduleCommand(
                        "supplied", command.requestId(), UUID.randomUUID(), 0)));
        assertEquals(1, requestCount());
    }

    @Test
    void newKeyRequiresCurrentVersionEvenWhenAlreadyCancelled() {
        application().cancel(command);
        WorkSchedule cancelled = schedule();
        assertThrows(ScheduleCancellationService.StaleScheduleVersionException.class,
                () -> application().cancel(newCommand(0)));
        assertEquals(new ScheduleCancellationResult(scheduleId, 1),
                application().cancel(newCommand(1)));
        assertEquals(cancelled.getUpdatedAt(), schedule().getUpdatedAt());
        assertEquals(2, requestCount());
    }

    @Test
    void denialAtEachBoundaryAndOriginalKeyRecovery() {
        assertThrows(AccessDeniedException.class, () -> defaultApplication.cancel(command));
        authorization.attemptAllowed = false;
        assertThrows(AccessDeniedException.class, () -> application().cancel(command));
        authorization.attemptAllowed = true;
        authorization.newCancellationAllowed = false;
        assertThrows(AccessDeniedException.class, () -> application().cancel(command));
        assertEquals(0, requestCount());
        assertEquals(WorkSchedule.Status.SCHEDULED, schedule().getStatus());

        authorization.newCancellationAllowed = true;
        authorization.disclosureAllowed = false;
        assertThrows(AccessDeniedException.class, () -> application().cancel(command));
        assertEquals(WorkSchedule.Status.CANCELLED, schedule().getStatus());
        assertEquals(1, requestCount());

        authorization.disclosureAllowed = true;
        authorization.newCancellationAllowed = false;
        assertEquals(new ScheduleCancellationResult(scheduleId, 1), application().cancel(command));
    }

    @Test
    void serviceAndAccountHaveSeparateRequestNamespaces() {
        var original = authorization.principal;
        application().cancel(command);
        authorization.newCancellationAllowed = false;
        authorization.principal = new ScheduleVerifiedPrincipal("other-service", original.accountIdentity());
        assertThrows(AccessDeniedException.class, () -> application().cancel(command));
        authorization.principal = new ScheduleVerifiedPrincipal(original.serviceIdentity(), "other-account");
        assertThrows(AccessDeniedException.class, () -> application().cancel(command));
        authorization.principal = original;
        assertEquals(new ScheduleCancellationResult(scheduleId, 1), application().cancel(command));
        assertEquals(1, requestCount());
    }

    @Test
    void failedRetryRecordInsertRollsBackFlushedScheduleChange() {
        // Occupy the request key inside the transaction before the service inserts it.
        assertThrows(org.springframework.dao.DuplicateKeyException.class, () ->
                cancellation.cancel(command, () -> { }, assignment -> jdbc.update(
                        """
                        INSERT INTO schedule_cancellation_request (
                            caller_id, request_id, schedule_id,
                            expected_version, result_version, created_at
                        )
                        VALUES (?, ?, ?, 0, 0, now())
                        """,
                        command.callerId(), command.requestId(), scheduleId
                )));
        assertEquals(WorkSchedule.Status.SCHEDULED, schedule().getStatus());
        assertEquals(0L, schedule().getVersion());
        assertEquals(0, requestCount());
        assertEquals(new ScheduleCancellationResult(scheduleId, 1), application().cancel(command));
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void concurrentAttemptsSerializeByKeyOrSchedule(boolean sameKey) throws Exception {
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        var second = sameKey ? command : newCommand(0);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var firstResult = workers.submit(() -> race(command, ready, start));
            var secondResult = workers.submit(() -> race(second, ready, start));
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            int succeeded = 0;
            for (var future : java.util.List.of(firstResult, secondResult)) {
                try {
                    assertEquals(new ScheduleCancellationResult(scheduleId, 1),
                            future.get(10, TimeUnit.SECONDS));
                    succeeded++;
                } catch (ExecutionException exception) {
                    assertInstanceOf(ScheduleCancellationService.StaleScheduleVersionException.class,
                            exception.getCause());
                }
            }
            assertEquals(sameKey ? 2 : 1, succeeded);
        }
        assertEquals(1, requestCount());
        assertEquals(1L, schedule().getVersion());
    }

    @ParameterizedTest
    @ValueSource(strings = {"request", "replay", "row"})
    void revocationDuringDatabaseWaitDeniesAttempt(String wait) throws Exception {
        boolean replay = wait.equals("replay");
        if (replay) {
            application().cancel(command);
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
                    String key = "schedule-cancellation:" + scope.length() + ":" + scope
                            + ":" + command.requestId();
                    statement.setObject(1, wait.equals("row") ? scheduleId : key);
                    statement.execute();
                }

                var result = worker.submit(() -> application().cancel(command));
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

    private ScheduleCancellationResult race(
            CancelScheduleCommand attempt, CountDownLatch ready, CountDownLatch start
    ) throws InterruptedException {
        ready.countDown();
        assertTrue(start.await(5, TimeUnit.SECONDS));
        return application().cancel(attempt);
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

    private WorkSchedule schedule() {
        return schedules.findById(scheduleId).orElseThrow();
    }

    private int requestCount() {
        return jdbc.queryForObject("SELECT count(*) FROM schedule_cancellation_request WHERE schedule_id = ?",
                Integer.class, scheduleId);
    }

    private CancelScheduleCommand newCommand(long version) {
        return new CancelScheduleCommand("supplied", UUID.randomUUID(), scheduleId, version);
    }

    private ScheduleCancellationApplicationService application() {
        return new ScheduleCancellationApplicationService(authorization, cancellation);
    }

    private static final class Authorization implements ScheduleCancellationAuthorization {
        private ScheduleVerifiedPrincipal principal =
                new ScheduleVerifiedPrincipal("synthetic-service", "synthetic-account");
        private volatile boolean attemptAllowed = true;
        private boolean newCancellationAllowed = true;
        private boolean disclosureAllowed = true;

        @Override
        public ScheduleVerifiedPrincipal verifyPrincipal(CancelScheduleCommand command) {
            return principal;
        }

        @Override
        public void requireAuthorizedAttempt(CancelScheduleCommand command) {
            assertEquals(principal.callerScope(), command.callerId());
            if (!attemptAllowed) {
                throw new AccessDeniedException("Synthetic attempt denial");
            }
        }

        @Override
        public void requireNewCancellation(CancelScheduleCommand command, String assignmentId) {
            assertTrue(assignmentId.startsWith("synthetic-"));
            if (!newCancellationAllowed) {
                throw new AccessDeniedException("Synthetic cancellation denial");
            }
        }

        @Override
        public void requireResultDisclosure(
                CancelScheduleCommand command, ScheduleCancellationResult result
        ) {
            assertEquals(command.scheduleId(), result.scheduleId());
            if (!disclosureAllowed) {
                throw new AccessDeniedException("Synthetic disclosure denial");
            }
        }
    }
}