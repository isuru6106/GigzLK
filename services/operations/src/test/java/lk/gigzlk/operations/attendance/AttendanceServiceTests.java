package lk.gigzlk.operations.attendance;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import lk.gigzlk.operations.scheduling.WorkSchedule;
import lk.gigzlk.operations.scheduling.WorkScheduleRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

import static lk.gigzlk.operations.attendance.AttendanceAction.CHECK_IN;
import static lk.gigzlk.operations.attendance.AttendanceAction.CHECK_OUT;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class AttendanceServiceTests {

    @Autowired private AttendanceService defaultService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;
    @Autowired private WorkScheduleRepository schedules;
    @Autowired private PlatformTransactionManager transactionManager;

    private final String assignment = "synthetic-" + UUID.randomUUID();
    private final TestAuthorization authorization = new TestAuthorization();
    private UUID scheduleId;

    @BeforeEach
    void createSchedule() {
        Instant start = Instant.parse("2026-12-03T03:00:00Z");
        scheduleId = schedules.saveAndFlush(WorkSchedule.create(
                assignment, start, start.plusSeconds(3600), "Asia/Colombo", start
        )).getId();
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM schedule_attendance WHERE schedule_id = ?", scheduleId);
        jdbc.update("DELETE FROM work_schedule WHERE id = ?", scheduleId);
    }

    @Test
    void recordsOrderedTransitionsAndReplaysEachOriginalTimestamp() {
        AttendanceService service = service();
        assertThrows(IllegalStateException.class, () -> service.record(scheduleId, CHECK_OUT));
        assertEquals(0, recordCount());
        Instant checkIn = service.record(scheduleId, CHECK_IN);
        Instant checkOut = service.record(scheduleId, CHECK_OUT);
        assertFalse(checkOut.isBefore(checkIn));
        assertEquals(checkIn, service.record(scheduleId, CHECK_IN));
        assertEquals(checkOut, service.record(scheduleId, CHECK_OUT));
        assertEquals(1, recordCount());
    }

    @Test
    void bindsRecordsToVerifiedWorkerAndChecksEachAction() {
        AttendanceService service = service();
        assertThrows(AccessDeniedException.class, () -> defaultService.record(scheduleId, CHECK_IN));
        authorization.actionAllowed = false;
        assertThrows(AccessDeniedException.class, () -> service.record(scheduleId, CHECK_IN));
        assertEquals(0, recordCount());
        authorization.actionAllowed = true;

        Instant initial = service.record(scheduleId, CHECK_IN);
        authorization.principal = new ScheduleVerifiedPrincipal("second-service", "first-worker");
        assertEquals(initial, service.record(scheduleId, CHECK_IN));
        authorization.principal = new ScheduleVerifiedPrincipal("second-service", "second-worker");
        assertThrows(IllegalStateException.class, () -> service.record(scheduleId, CHECK_OUT));
        service.record(scheduleId, CHECK_IN);
        assertEquals(2, recordCount());

        authorization.actionAllowed = false;
        assertThrows(AccessDeniedException.class, () -> service.record(scheduleId, CHECK_IN));
    }

    @Test
    void cancellationAllowsClosingAnExistingRecordButBlocksNewCheckIns() {
        AttendanceService service = service();
        Instant initial = service.record(scheduleId, CHECK_IN);
        WorkSchedule schedule = schedules.findById(scheduleId).orElseThrow();
        schedule.cancel(Instant.now());
        schedules.saveAndFlush(schedule);

        assertEquals(initial, service.record(scheduleId, CHECK_IN));
        assertFalse(service.record(scheduleId, CHECK_OUT).isBefore(initial));
        authorization.principal = new ScheduleVerifiedPrincipal("synthetic-service", "second-worker");
        assertThrows(IllegalStateException.class, () -> service.record(scheduleId, CHECK_IN));
        assertEquals(1, recordCount());
    }

    @Test
    void concurrentCheckInsReturnOneStoredTransition() throws Exception {
        AttendanceService service = service();
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Instant> checkIn = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return service.record(scheduleId, CHECK_IN);
            };
            var first = workers.submit(checkIn);
            var second = workers.submit(checkIn);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            assertEquals(first.get(5, TimeUnit.SECONDS), second.get(5, TimeUnit.SECONDS));
        }
        assertEquals(1, recordCount());
    }

    @Test
    void principalChangeDuringScheduleLockWaitDeniesTheTransition() throws Exception {
        AttendanceService service = service();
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
                try (var statement = holder.prepareStatement("SELECT id FROM work_schedule WHERE id = ? FOR UPDATE")) {
                    statement.setObject(1, scheduleId);
                    statement.execute();
                }
                var result = worker.submit(() -> service.record(scheduleId, CHECK_IN));
                awaitBlockedBy(pid);
                authorization.principal = new ScheduleVerifiedPrincipal("synthetic-service", "second-worker");
                holder.rollback();
                var error = assertThrows(ExecutionException.class, () -> result.get(5, TimeUnit.SECONDS));
                assertInstanceOf(AccessDeniedException.class, error.getCause());
            } finally {
                holder.rollback();
            }
        }
        assertEquals(0, recordCount());
    }

    private void awaitBlockedBy(int pid) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            if (Boolean.TRUE.equals(jdbc.queryForObject("""
                    SELECT EXISTS (
                        SELECT 1 FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid))
                    )
                    """, Boolean.class, pid))) {
                return;
            }
            Thread.sleep(20);
        }
        fail("PostgreSQL did not report the expected lock wait");
    }

    private int recordCount() {
        return jdbc.queryForObject("SELECT count(*) FROM schedule_attendance WHERE schedule_id = ?",
                Integer.class, scheduleId);
    }

    private AttendanceService service() {
        return new AttendanceService(jdbc, authorization, transactionManager);
    }

    private final class TestAuthorization implements AttendanceAuthorization {
        private volatile ScheduleVerifiedPrincipal principal =
                new ScheduleVerifiedPrincipal("synthetic-service", "first-worker");
        private boolean actionAllowed = true;

        @Override
        public ScheduleVerifiedPrincipal verifyAttempt(UUID scheduleId, AttendanceAction action) {
            return principal;
        }

        @Override
        public void requireAuthorizedAction(
                ScheduleVerifiedPrincipal principal, AttendanceAction action,
                UUID requestedSchedule, String requestedAssignment, long scheduleVersion, WorkSchedule.Status status
        ) {
            assertEquals(scheduleId, requestedSchedule);
            assertEquals(assignment, requestedAssignment);
            assertEquals(this.principal, principal);
            assertEquals(status == WorkSchedule.Status.CANCELLED ? 1L : 0L, scheduleVersion);
            if (!actionAllowed) {
                throw new AccessDeniedException("Synthetic attendance denial");
            }
        }
    }
}