package lk.gigzlk.operations.attendance;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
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

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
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
        scheduleId = schedules.saveAndFlush(lk.gigzlk.operations.scheduling.SyntheticSchedules.create(
                assignment, start, start.plusSeconds(3600), "Asia/Colombo", start
        )).getId();
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM attendance_outbox WHERE schedule_id = ?", scheduleId);
        jdbc.update("DELETE FROM attendance_evidence_consumption WHERE schedule_id = ?", scheduleId);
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
        List<StoredEvent> events = events();
        assertEquals(2, events.size());
        assertEvent(events.getFirst(), CHECK_IN, checkIn);
        assertEvent(events.getLast(), CHECK_OUT, checkOut);
        assertNotEquals(events.getFirst().id(), events.getLast().id());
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

    @Test
    void verifiedProofRecoversOriginalTimestampWithCurrentRecoveryAuthority() {
        var proof = evidence(CHECK_IN, 0);
        assertThrows(AccessDeniedException.class, () -> service().recordWithEvidence(proof));
        assertEquals(0, recordCount());
        assertEquals(0, proofCount());

        var verifier = new TestEvidenceAuthorization();
        var service = service(verifier);
        Instant recorded = service.recordWithEvidence(proof);
        StoredEvent event = events().getFirst();
        assertEvent(event, CHECK_IN, recorded);
        verifier.freshAllowed = false;
        verifier.recoveryAllowed = false;
        assertThrows(AccessDeniedException.class, () -> service.recordWithEvidence(proof));
        verifier.recoveryAllowed = true;
        assertEquals(recorded, service.recordWithEvidence(proof));
        assertEquals(List.of(event), events());
        assertEquals(1, proofCount());
        assertEquals(1, recordCount());
    }

    @Test
    void consumedEvidenceRejectsChangedActionVersionDigestAndWorker() {
        var service = service(new TestEvidenceAuthorization());
        var proof = evidence(CHECK_IN, 0);
        service.recordWithEvidence(proof);
        for (var changed : java.util.List.of(
                new AttendanceEvidenceCommand(scheduleId, CHECK_OUT, 0, proof.issuer(), proof.proofId(), proof.payloadDigest()),
                new AttendanceEvidenceCommand(scheduleId, CHECK_IN, 1, proof.issuer(), proof.proofId(), proof.payloadDigest()),
                new AttendanceEvidenceCommand(scheduleId, CHECK_IN, 0, proof.issuer(), proof.proofId(), "b".repeat(64))
        )) {
            assertThrows(AttendanceService.EvidenceConflictException.class, () -> service.recordWithEvidence(changed));
        }
        authorization.principal = new ScheduleVerifiedPrincipal("synthetic-service", "second-worker");
        assertThrows(AttendanceService.EvidenceConflictException.class, () -> service.recordWithEvidence(proof));
        assertEquals(1, proofCount());
        assertEquals(1, recordCount());
    }

    @Test
    void staleProofAndNewProofForExistingAttendanceRemainUnconsumed() {
        var service = service(new TestEvidenceAuthorization());
        assertThrows(IllegalStateException.class, () -> service.recordWithEvidence(evidence(CHECK_IN, 1)));
        assertEquals(0, recordCount());
        service.record(scheduleId, CHECK_IN);
        assertThrows(IllegalStateException.class, () -> service.recordWithEvidence(evidence(CHECK_IN, 0)));
        assertEquals(0, proofCount());
        service.recordWithEvidence(evidence(CHECK_OUT, 0));
        assertEquals(1, proofCount());
    }

    @Test
    void failedReceiptInsertRollsBackTheAttendanceTransition() {
        var proof = evidence(CHECK_OUT, 0);
        service().record(scheduleId, CHECK_IN);
        var verifier = new AttendanceEvidenceAuthorization() {
            @Override
            public void requireFreshProof(
                    ScheduleVerifiedPrincipal principal, AttendanceEvidenceCommand command, String assignmentId
            ) {
                // Occupy the proof key after lookup so the final insert fails.
                jdbc.update("""
                        INSERT INTO attendance_evidence_consumption (
                            issuer, proof_id, schedule_id, worker_identity, schedule_version,
                            action, payload_digest, recorded_at
                        )
                        VALUES (?, ?, ?, ?, 0, 'CHECK_IN', ?, clock_timestamp())
                        """, proof.issuer(), proof.proofId(), scheduleId,
                        principal.accountIdentity(), proof.payloadDigest());
            }
        };
        assertThrows(org.springframework.dao.DuplicateKeyException.class,
                () -> service(verifier).recordWithEvidence(proof));
        assertNull(jdbc.queryForObject("SELECT checked_out_at FROM schedule_attendance WHERE schedule_id = ?",
                java.time.OffsetDateTime.class, scheduleId));
        assertEquals(0, proofCount());
        assertEquals(1, events().size());
        assertNotNull(service(new TestEvidenceAuthorization()).recordWithEvidence(proof));
        assertEquals(1, proofCount());
    }

    @Test
    void concurrentEvidenceRetriesShareOneTransitionAndReceipt() throws Exception {
        var proof = evidence(CHECK_IN, 0);
        var service = service(new TestEvidenceAuthorization());
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Instant> checkIn = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return service.recordWithEvidence(proof);
            };
            var first = workers.submit(checkIn);
            var second = workers.submit(checkIn);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            assertEquals(first.get(5, TimeUnit.SECONDS), second.get(5, TimeUnit.SECONDS));
        }
        assertEquals(1, proofCount());
        assertEquals(1, recordCount());
        assertEquals(1, events().size());
    }

    @Test
    void failedEventInsertRollsBackAttendanceAndLeavesProofUnused() {
        service().record(scheduleId, CHECK_IN);
        var proof = evidence(CHECK_OUT, 0);
        var verifier = new AttendanceEvidenceAuthorization() {
            @Override
            public void requireFreshProof(
                    ScheduleVerifiedPrincipal principal, AttendanceEvidenceCommand command, String assignmentId
            ) {
                // Occupy the check-out event key inside this transaction.
                jdbc.update("""
                        INSERT INTO attendance_outbox (
                            event_id, schedule_id, worker_identity, action, schedule_version, occurred_at
                        ) VALUES (?, ?, ?, 'CHECK_OUT', 0, clock_timestamp())
                        """, UUID.randomUUID(), scheduleId, principal.accountIdentity());
            }
        };
        assertThrows(org.springframework.dao.DuplicateKeyException.class,
                () -> service(verifier).recordWithEvidence(proof));
        assertNull(jdbc.queryForObject("SELECT checked_out_at FROM schedule_attendance WHERE schedule_id = ?",
                OffsetDateTime.class, scheduleId));
        assertEquals(0, proofCount());
        assertEquals(1, events().size());

        Instant checkOut = service(new TestEvidenceAuthorization()).recordWithEvidence(proof);
        assertEvent(events().getLast(), CHECK_OUT, checkOut);
        assertEquals(1, proofCount());
    }

    private void assertEvent(StoredEvent event, AttendanceAction action, Instant occurredAt) {
        assertNotNull(event.id());
        assertEquals(scheduleId, event.scheduleId());
        assertEquals(authorization.principal.accountIdentity(), event.worker());
        assertEquals(action, event.action());
        assertEquals(0, event.scheduleVersion());
        assertEquals(occurredAt, event.occurredAt());
    }

    private List<StoredEvent> events() {
        return jdbc.query("""
                SELECT event_id, schedule_id, worker_identity, action, schedule_version, occurred_at
                FROM attendance_outbox
                WHERE schedule_id = ?
                ORDER BY occurred_at, action
                """, (rows, number) -> new StoredEvent(rows.getObject("event_id", UUID.class),
                rows.getObject("schedule_id", UUID.class), rows.getString("worker_identity"),
                AttendanceAction.valueOf(rows.getString("action")), rows.getLong("schedule_version"),
                rows.getObject("occurred_at", OffsetDateTime.class).toInstant()), scheduleId);
    }

    private record StoredEvent(
            UUID id, UUID scheduleId, String worker, AttendanceAction action, long scheduleVersion, Instant occurredAt
    ) {
    }
    private AttendanceEvidenceCommand evidence(AttendanceAction action, long version) {
        return new AttendanceEvidenceCommand(scheduleId, action, version,
                "synthetic-issuer", UUID.randomUUID(), "a".repeat(64));
    }

    private int proofCount() {
        return jdbc.queryForObject("SELECT count(*) FROM attendance_evidence_consumption WHERE schedule_id = ?",
                Integer.class, scheduleId);
    }

    private AttendanceService service(AttendanceEvidenceAuthorization verifier) {
        return new AttendanceService(jdbc, authorization, verifier, transactionManager);
    }

    private final class TestEvidenceAuthorization implements AttendanceEvidenceAuthorization {
        private boolean freshAllowed = true;
        private boolean recoveryAllowed = true;

        @Override
        public void requireFreshProof(
                ScheduleVerifiedPrincipal principal, AttendanceEvidenceCommand command, String assignmentId
        ) {
            assertEquals(assignment, assignmentId);
            if (!freshAllowed) {
                throw new AccessDeniedException("Synthetic proof is no longer fresh");
            }
        }

        @Override
        public void requireAuthorizedRecovery(
                ScheduleVerifiedPrincipal principal, AttendanceEvidenceCommand command, String assignmentId
        ) {
            assertEquals(assignment, assignmentId);
            if (!recoveryAllowed) {
                throw new AccessDeniedException("Synthetic proof recovery denial");
            }
        }
    }
    private int recordCount() {
        return jdbc.queryForObject("SELECT count(*) FROM schedule_attendance WHERE schedule_id = ?",
                Integer.class, scheduleId);
    }

    private AttendanceService service() {
        return service(new UnavailableAttendanceEvidenceAuthorization());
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