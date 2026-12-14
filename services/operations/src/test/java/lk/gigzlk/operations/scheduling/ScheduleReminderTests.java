package lk.gigzlk.operations.scheduling;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ScheduleReminderTests {

    @Autowired private ScheduleReminderService reminders;
    @Autowired private ScheduleCancellationService cancellation;
    @Autowired private ScheduleReschedulingService rescheduling;
    @Autowired private WorkScheduleRepository schedules;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ReminderHandoffPreparation preparation;
    @Autowired private DataSource dataSource;

    private final List<UUID> created = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        for (UUID id : created) {
            jdbc.update("DELETE FROM schedule_reminder_handoff WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM schedule_reminder_candidate WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM schedule_cancellation_request WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM schedule_rescheduling_request WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM work_schedule WHERE id = ?", id);
        }
    }

    @Test
    void handoffDeniesLeaseThatExpiresWhileWaitingOnUnchangedLockedRows() throws Exception {
        UUID id=dueSchedule();
        var claim=reminders.claimDue(100,Duration.ofSeconds(4)).stream()
                .filter(c -> c.candidate().scheduleId().equals(id)).findFirst().orElseThrow();
        var checks=new AtomicInteger();
        var executor=Executors.newSingleThreadExecutor();
        try (var blocker=dataSource.getConnection()) {
            blocker.setAutoCommit(false);
            try {
                int blockerPid;
                try (var statement=blocker.createStatement();var rows=statement.executeQuery("SELECT pg_backend_pid()")) {
                    assertTrue(rows.next());blockerPid=rows.getInt(1);
                }
                try (var statement=blocker.prepareStatement("""
                        SELECT s.id FROM work_schedule s
                        JOIN schedule_reminder_candidate r ON r.schedule_id=s.id
                        WHERE s.id=? AND r.schedule_version=? AND r.lead_seconds=1800
                        FOR UPDATE OF s,r
                        """)) {
                    statement.setObject(1,id);statement.setLong(2,claim.candidate().scheduleVersion());
                    try (var rows=statement.executeQuery()) { assertTrue(rows.next()); }
                }
                var pending=executor.submit(() -> preparation.prepare(claim,1800,UUID.randomUUID(),"EMAIL",
                        (candidate,recipient,channel) -> checks.incrementAndGet()));
                awaitDatabaseCondition(() -> Boolean.TRUE.equals(jdbc.queryForObject("""
                        SELECT EXISTS(SELECT 1 FROM pg_stat_activity
                        WHERE datname=current_database() AND ?=ANY(pg_blocking_pids(pid)))
                        """,Boolean.class,blockerPid)),"Preparation must actually wait on Transaction A's row lock");
                assertTrue(databaseTime().isBefore(claim.expiresAt()),"Lock wait must begin before lease expiry");
                awaitLeaseExpiry(claim);
                // No UPDATE occurs in Transaction A: tuple rechecks cannot rescue a stale clock predicate.
                blocker.commit();
                var failure=assertThrows(ExecutionException.class,() -> pending.get(5,TimeUnit.SECONDS));
                assertInstanceOf(org.springframework.security.access.AccessDeniedException.class,failure.getCause());
                assertEquals(1,checks.get(),"Expired work must be denied before the post-lock authority callback");
                assertNoHandoff(id);
            } finally {
                blocker.rollback();executor.shutdownNow();
                assertTrue(executor.awaitTermination(10,TimeUnit.SECONDS));
            }
        }
    }

    @Test
    void handoffDeniesLeaseThatExpiresInsidePostLockRecipientCallback() {
        UUID id=dueSchedule();
        var claim=reminders.claimDue(100,Duration.ofSeconds(4)).stream()
                .filter(c -> c.candidate().scheduleId().equals(id)).findFirst().orElseThrow();
        var checks=new AtomicInteger();
        assertThrows(org.springframework.security.access.AccessDeniedException.class,
                () -> preparation.prepare(claim,1800,UUID.randomUUID(),"EMAIL",(candidate,recipient,channel) -> {
                    if(checks.incrementAndGet()==2) {
                        assertTrue(databaseTime().isBefore(claim.expiresAt()),"Lease must be valid on callback entry");
                        awaitLeaseExpiry(claim);
                    }
                }));
        assertEquals(2,checks.get());
        assertNoHandoff(id);
    }

    @Test
    void handoffRejectsClaimOwnerChangedDuringCallbackAndRollsBackCallbackWrite() {
        UUID id=dueSchedule();
        var claim=reminders.claimDue(100,Duration.ofMinutes(2)).stream()
                .filter(c -> c.candidate().scheduleId().equals(id)).findFirst().orElseThrow();
        var checks=new AtomicInteger();
        assertThrows(org.springframework.security.access.AccessDeniedException.class,
                () -> preparation.prepare(claim,1800,UUID.randomUUID(),"EMAIL",(candidate,recipient,channel) -> {
                    if(checks.incrementAndGet()==2) {
                        assertEquals(1,jdbc.update("""
                                UPDATE schedule_reminder_candidate SET claim_token=?
                                WHERE schedule_id=? AND schedule_version=? AND lead_seconds=1800
                                """,UUID.randomUUID(),id,claim.candidate().scheduleVersion()));
                    }
                }));
        assertEquals(claim.token(),jdbc.queryForObject("""
                SELECT claim_token FROM schedule_reminder_candidate
                WHERE schedule_id=? AND schedule_version=? AND lead_seconds=1800
                """,UUID.class,id,claim.candidate().scheduleVersion()));
        assertNoHandoff(id);
    }

    private void assertNoHandoff(UUID scheduleId) {
        assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM schedule_reminder_handoff WHERE schedule_id=?",
                Integer.class,scheduleId));
    }

    private void awaitLeaseExpiry(ScheduleReminderClaim claim) {
        awaitDatabaseCondition(() -> Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT clock_timestamp()>=?",Boolean.class,claim.expiresAt().atOffset(java.time.ZoneOffset.UTC))),
                "Database clock must reach the original lease expiry");
    }

    private void awaitDatabaseCondition(BooleanSupplier condition,String description) {
        long deadline=System.nanoTime()+Duration.ofSeconds(10).toNanos();
        while(!condition.getAsBoolean()) {
            if(System.nanoTime()>=deadline) fail(description);
            try {Thread.sleep(10);} catch(InterruptedException failure) {
                Thread.currentThread().interrupt();throw new AssertionError(description,failure);
            }
        }
    }

    @Test
    void durableRecipientPreparationRetainsIdentityAcrossConcurrentRetries() throws Exception {
        UUID id = schedule(Instant.now().plusSeconds(300).truncatedTo(java.time.temporal.ChronoUnit.MICROS), "UTC");
        assertTrue(reminders.materialize(id));
        var claim = reminders.claimDue(100, Duration.ofMinutes(1)).stream()
                .filter(c -> c.candidate().scheduleId().equals(id)).findFirst().orElseThrow();
        var recipient = UUID.randomUUID();
        ReminderHandoffPreparation.Authority authority = (candidate, target, channel) -> {};
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<ReminderHandoffPreparation.Prepared> run =
                    () -> preparation.prepare(claim,1800,recipient,"EMAIL",authority);
            var a = workers.submit(run);var b = workers.submit(run);
            assertEquals(a.get(5,TimeUnit.SECONDS),b.get(5,TimeUnit.SECONDS));
            assertEquals(1,jdbc.queryForObject("SELECT count(*) FROM schedule_reminder_handoff WHERE schedule_id=?",Integer.class,id));
            assertThrows(org.springframework.security.access.AccessDeniedException.class,
                    () -> preparation.prepare(claim,1800,recipient,"EMAIL",(candidate,target,channel) -> {throw new org.springframework.security.access.AccessDeniedException("Fixture denied");}));
            jdbc.update("UPDATE work_schedule SET version=version+1 WHERE id=?",id);
            assertThrows(org.springframework.security.access.AccessDeniedException.class,
                    () -> preparation.prepare(claim,1800,recipient,"EMAIL",authority));
        } finally {
            jdbc.update("DELETE FROM schedule_reminder_handoff WHERE schedule_id=?",id);
        }
    }

    @Test
    void leadTimeUsesElapsedTimeAcrossDaylightSavingChange() {
        // New York advances from 01:59 to 03:00 during this 30-minute lead time.
        Instant start = Instant.parse("2026-03-08T07:15:00Z");
        Instant due = Instant.parse("2026-03-08T06:45:00Z");
        UUID id = schedule(start, "America/New_York");
        assertTrue(reminders.materialize(id));
        assertTrue(dueFor(reminders, id, due.minusSeconds(60), due.minusNanos(1)).isEmpty());
        assertEquals(List.of(new ScheduleReminderCandidate(id, 0, start, "America/New_York", due)),
                dueFor(reminders, id, due.minusSeconds(60), due));
        assertTrue(dueFor(reminders, id, due, due.plusSeconds(1)).isEmpty());
        assertTrue(dueFor(reminders, id, due.minusSeconds(60), start).isEmpty());
    }

    @Test
    void changingLeadTimeUsesOnlyCandidatesForTheActivePolicy() {
        Instant start = Instant.parse("2026-12-07T12:00:00Z");
        UUID id = schedule(start, "UTC");
        ScheduleReminderService early = new ScheduleReminderService(jdbc, "PT1H");
        Instant earlyDue = start.minusSeconds(3600);
        assertTrue(early.materialize(id));
        assertTrue(dueFor(reminders, id, earlyDue.minusSeconds(1), earlyDue).isEmpty());
        assertEquals(earlyDue, dueFor(early, id, earlyDue.minusSeconds(1), earlyDue).getFirst().dueAt());

        assertTrue(reminders.materialize(id));
        Instant due = start.minusSeconds(1800);
        assertEquals(due, dueFor(reminders, id, earlyDue.minusSeconds(1), due).getFirst().dueAt());
        assertEquals(1, dueFor(early, id, earlyDue.minusSeconds(1), due).size());
    }

    @Test
    void concurrentMaterializationCreatesOneCandidate() throws Exception {
        UUID id = schedule(Instant.parse("2026-12-08T12:00:00Z"), "UTC");
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Boolean> materialize = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return reminders.materialize(id);
            };
            var first = workers.submit(materialize);
            var second = workers.submit(materialize);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            assertNotEquals(first.get(5, TimeUnit.SECONDS), second.get(5, TimeUnit.SECONDS));
        }
        assertFalse(reminders.materialize(id));
        assertEquals(1, jdbc.queryForObject(
                "SELECT count(*) FROM schedule_reminder_candidate WHERE schedule_id = ?",
                Integer.class, id
        ));
    }

    @Test
    void reschedulingAndCancellationMakeOldCandidatesIneligible() {
        Instant original = Instant.parse("2026-12-09T12:00:00Z");
        Instant updated = original.plusSeconds(900);
        UUID id = schedule(original, "UTC");
        assertTrue(reminders.materialize(id));
        Instant oldDue = original.minusSeconds(1800);
        Instant newDue = updated.minusSeconds(1800);

        rescheduling.reschedule(new RescheduleScheduleCommand("synthetic", UUID.randomUUID(),
                id, 0, updated, updated.plusSeconds(3600), "Asia/Colombo"), () -> { }, ignored -> { });
        assertTrue(dueFor(reminders, id, oldDue.minusSeconds(1), oldDue).isEmpty());
        assertTrue(reminders.materialize(id));
        assertEquals(List.of(new ScheduleReminderCandidate(id, 1, updated, "Asia/Colombo", newDue)),
                dueFor(reminders, id, oldDue.minusSeconds(1), newDue));

        cancellation.cancel(new CancelScheduleCommand("synthetic", UUID.randomUUID(), id, 1),
                () -> { }, ignored -> { });
        assertFalse(reminders.materialize(id));
        assertTrue(dueFor(reminders, id, oldDue.minusSeconds(1), newDue).isEmpty());
    }

    @Test
    void rejectsInvalidLeadTimesAndWindows() {
        for (String value : List.of("PT0S", "PT-1S", "PT0.5S", "P8D", "invalid")) {
            assertThrows(RuntimeException.class, () -> new ScheduleReminderService(jdbc, value));
        }
        assertThrows(IllegalArgumentException.class, () -> reminders.findDue(Instant.EPOCH, Instant.EPOCH));
        assertFalse(reminders.materialize(UUID.randomUUID()));
    }

    @Test
    void automaticScanIncludesDueAndUpcomingCandidatesAtTheWindowBoundary() {
        Instant scanTime = Instant.parse("2095-02-01T12:00:00Z");
        Duration lookAhead = Duration.ofMinutes(15);
        UUID started = schedule(scanTime, "UTC");
        UUID overdue = schedule(scanTime.plusSeconds(1), "UTC");
        UUID boundary = schedule(scanTime.plusSeconds(2700), "UTC");
        UUID outside = schedule(scanTime.plusSeconds(2700).plusNanos(1000), "UTC");
        UUID cancelled = schedule(scanTime.plusSeconds(600), "UTC");
        cancellation.cancel(new CancelScheduleCommand("synthetic", UUID.randomUUID(), cancelled, 0),
                () -> { }, ignored -> { });

        assertEquals(2, reminders.materializeUpcoming(scanTime, lookAhead));
        assertEquals(0, candidateCount(started));
        assertEquals(1, candidateCount(overdue));
        assertEquals(1, candidateCount(boundary));
        assertEquals(0, candidateCount(outside));
        assertEquals(0, candidateCount(cancelled));
        assertEquals(0, reminders.materializeUpcoming(scanTime, lookAhead));
        assertEquals(1, reminders.materializeUpcoming(scanTime.plusNanos(1000), lookAhead));
        assertEquals(1, candidateCount(outside));
    }

    @Test
    void repeatedScansAdvancePastMaterializedRowsWithEqualStartTimes() {
        Instant scanTime = Instant.parse("2095-02-02T12:00:00Z");
        for (int index = 0; index < 101; index++) {
            schedule(scanTime.plusSeconds(1800), "UTC");
        }
        assertEquals(100, reminders.materializeUpcoming(scanTime, Duration.ZERO));

        ScheduleReminderService restarted = new ScheduleReminderService(jdbc, "PT30M");
        assertEquals(1, restarted.materializeUpcoming(scanTime, Duration.ZERO));
        assertEquals(0, restarted.materializeUpcoming(scanTime, Duration.ZERO));
        assertTrue(created.stream().allMatch(id -> candidateCount(id) == 1));
    }

    @Test
    void scanMaterializesNewVersionAfterRescheduleAndSkipsItAfterCancellation() {
        Instant scanTime = Instant.parse("2095-02-03T12:00:00Z");
        Instant original = scanTime.plusSeconds(600);
        Instant updated = scanTime.plusSeconds(1200);
        UUID id = schedule(original, "UTC");
        assertEquals(1, reminders.materializeUpcoming(scanTime, Duration.ZERO));

        rescheduling.reschedule(new RescheduleScheduleCommand("synthetic", UUID.randomUUID(),
                id, 0, updated, updated.plusSeconds(3600), "UTC"), () -> { }, ignored -> { });
        assertEquals(1, reminders.materializeUpcoming(scanTime, Duration.ZERO));
        assertEquals(List.of(new ScheduleReminderCandidate(id, 1, updated, "UTC", updated.minusSeconds(1800))),
                dueFor(reminders, id, scanTime.minusSeconds(1800), scanTime));
        cancellation.cancel(new CancelScheduleCommand("synthetic", UUID.randomUUID(), id, 1),
                () -> { }, ignored -> { });
        assertEquals(0, reminders.materializeUpcoming(scanTime, Duration.ZERO));
        assertTrue(dueFor(reminders, id, scanTime.minusSeconds(1800), scanTime).isEmpty());
    }

    @Test
    void concurrentScansMaterializeOneCandidatePerVersion() throws Exception {
        Instant scanTime = Instant.parse("2095-02-04T12:00:00Z");
        UUID id = schedule(scanTime.plusSeconds(1200), "UTC");
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> scan = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return reminders.materializeUpcoming(scanTime, Duration.ZERO);
            };
            var first = workers.submit(scan);
            var second = workers.submit(scan);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            assertEquals(1, first.get(5, TimeUnit.SECONDS) + second.get(5, TimeUnit.SECONDS));
        }
        assertEquals(1, candidateCount(id));
    }

    private int candidateCount(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM schedule_reminder_candidate WHERE schedule_id = ?",
                Integer.class, id);
    }
    @Test
    void concurrentWorkersClaimOneCandidateOnce() throws Exception {
        UUID id = dueSchedule();
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<List<ScheduleReminderClaim>> claim = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return reminders.claimDue(1, Duration.ofMinutes(2));
            };
            var first = workers.submit(claim);
            var second = workers.submit(claim);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            var claims = new ArrayList<>(first.get(5, TimeUnit.SECONDS));
            claims.addAll(second.get(5, TimeUnit.SECONDS));
            assertEquals(1, claims.size());
            assertEquals(id, claims.getFirst().candidate().scheduleId());
        }
        assertTrue(reminders.claimDue(1, Duration.ofMinutes(2)).isEmpty());
    }

    @Test
    void expiredClaimsCanBeRecoveredAndStaleTokensCannotSettle() {
        UUID id = dueSchedule();
        var original = reminders.claimDue(1, Duration.ofMinutes(2)).getFirst();
        jdbc.update("""
                UPDATE schedule_reminder_candidate
                SET claim_expires_at = clock_timestamp() - INTERVAL '1 second'
                WHERE schedule_id = ?
                """, id);
        assertFalse(reminders.complete(original));
        assertFalse(reminders.release(original));

        var recovered = reminders.claimDue(1, Duration.ofMinutes(2)).getFirst();
        assertEquals(original.candidate(), recovered.candidate());
        assertNotEquals(original.token(), recovered.token());
        assertFalse(reminders.complete(original));
        assertFalse(reminders.release(original));
        assertTrue(reminders.complete(recovered));
        assertFalse(reminders.complete(recovered));
        assertTrue(reminders.claimDue(1, Duration.ofMinutes(2)).isEmpty());
        Instant due = recovered.candidate().dueAt();
        assertTrue(dueFor(reminders, id, due.minusSeconds(1), due).isEmpty());
    }

    @Test
    void releaseMakesTheCandidateImmediatelyClaimableWithANewToken() {
        UUID id = dueSchedule();
        var first = reminders.claimDue(1, Duration.ofMinutes(2)).getFirst();
        assertEquals(id, first.candidate().scheduleId());
        assertTrue(reminders.release(first));

        var next = reminders.claimDue(1, Duration.ofMinutes(2)).getFirst();
        assertNotEquals(first.token(), next.token());
        assertFalse(reminders.release(first));
        assertTrue(reminders.complete(next));
    }

    @Test
    void scheduleChangesBlockCompletionAndNewClaimsForTheOldVersion() {
        UUID id = dueSchedule();
        var original = reminders.claimDue(1, Duration.ofMinutes(2)).getFirst();
        Instant updated = original.candidate().startsAt().plusSeconds(60);
        rescheduling.reschedule(new RescheduleScheduleCommand("synthetic", UUID.randomUUID(),
                id, 0, updated, updated.plusSeconds(3600), "UTC"), () -> { }, ignored -> { });

        assertFalse(reminders.complete(original));
        assertTrue(reminders.release(original));
        assertTrue(reminders.claimDue(1, Duration.ofMinutes(2)).isEmpty());
        assertTrue(reminders.materialize(id));
        var revised = reminders.claimDue(1, Duration.ofMinutes(2)).getFirst();
        assertEquals(1, revised.candidate().scheduleVersion());

        cancellation.cancel(new CancelScheduleCommand("synthetic", UUID.randomUUID(), id, 1),
                () -> { }, ignored -> { });
        assertFalse(reminders.complete(revised));
        assertTrue(reminders.claimDue(1, Duration.ofMinutes(2)).isEmpty());
    }

    @Test
    void claimFiltersFutureAndStartedWorkAndHonorsBatchSize() {
        Instant now = databaseTime();
        UUID started = schedule(now.minusSeconds(5), "UTC");
        UUID future = schedule(now.plusSeconds(3600), "UTC");
        assertTrue(reminders.materialize(started));
        assertTrue(reminders.materialize(future));
        UUID first = dueSchedule();
        UUID second = dueSchedule();
        var batch = reminders.claimDue(1, Duration.ofMinutes(15));
        assertEquals(1, batch.size());
        assertTrue(List.of(first, second).contains(batch.getFirst().candidate().scheduleId()));
        var remaining = reminders.claimDue(100, Duration.ofMinutes(15));
        assertEquals(1, remaining.size());
        assertNotEquals(batch.getFirst().candidate().scheduleId(), remaining.getFirst().candidate().scheduleId());
        assertEquals(batch.getFirst().candidate().startsAt(), batch.getFirst().expiresAt());
    }

    private UUID dueSchedule() {
        UUID id = schedule(databaseTime().plusSeconds(600), "UTC");
        assertTrue(reminders.materialize(id));
        return id;
    }

    private Instant databaseTime() {
        return jdbc.queryForObject("SELECT clock_timestamp()", java.time.OffsetDateTime.class).toInstant();
    }
    private UUID schedule(Instant start, String zone) {
        UUID id = schedules.saveAndFlush(lk.gigzlk.operations.scheduling.SyntheticSchedules.create(
                "synthetic-" + UUID.randomUUID(), start, start.plusSeconds(3600), zone, start.minusSeconds(3600)
        )).getId();
        created.add(id);
        return id;
    }

    private List<ScheduleReminderCandidate> dueFor(
            ScheduleReminderService service, UUID id, Instant after, Instant asOf
    ) {
        return service.findDue(after, asOf).stream()
                .filter(candidate -> id.equals(candidate.scheduleId()))
                .toList();
    }
}
