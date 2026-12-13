package lk.gigzlk.operations.attendance;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import static lk.gigzlk.operations.attendance.AttendanceAction.CHECK_IN;
import static lk.gigzlk.operations.attendance.AttendanceAction.CHECK_OUT;
import static lk.gigzlk.operations.attendance.AttendanceOutboxWorker.Result.*;
import static org.junit.jupiter.api.Assertions.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class AttendanceOutboxPublicationTests {

    private static final String WORKER = "synthetic-publication-worker";

    @Autowired private AttendanceOutboxPublicationRepository publications;
    @Autowired private JdbcTemplate jdbc;

    private final String assignment = "synthetic-publication-" + UUID.randomUUID();

    @AfterEach
    void cleanUp() {
        jdbc.update("""
                DELETE FROM attendance_outbox
                WHERE schedule_id IN (SELECT id FROM work_schedule WHERE assignment_id = ?)
                """, assignment);
        jdbc.update("""
                DELETE FROM schedule_attendance
                WHERE schedule_id IN (SELECT id FROM work_schedule WHERE assignment_id = ?)
                """, assignment);
        jdbc.update("DELETE FROM work_schedule WHERE assignment_id = ?", assignment);
    }

    @Test
    void checkoutWaitsForAcknowledgedCheckIn() {
        UUID schedule = schedule();
        UUID checkIn = event(schedule, CHECK_IN);
        UUID checkOut = event(schedule, CHECK_OUT);
        var claimed = publications.claimNext().orElseThrow();
        assertEquals(checkIn, claimed.event().id());
        assertTrue(publications.claimNext().isEmpty());
        assertTrue(publications.markPublished(claimed));

        var sent = new ArrayList<UUID>();
        var worker = new AttendanceOutboxWorker(publications, event -> {
            assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            sent.add(event.id());
            return true;
        });
        assertEquals(PUBLISHED, worker.processNext());
        assertEquals(List.of(checkOut), sent);
        assertEquals(NO_EVENT, worker.processNext());
    }

    @Test
    void recoveredLeaseFencesAFormerOwner() {
        UUID id = event(schedule(), CHECK_IN);
        var original = publications.claimNext().orElseThrow();
        assertEquals(id, original.event().id());
        jdbc.update("""
                UPDATE attendance_outbox SET lease_expires_at = clock_timestamp() - INTERVAL '1 second'
                WHERE event_id = ?
                """, id);
        assertFalse(publications.markPublished(original));

        var recovered = publications.claimNext().orElseThrow();
        assertEquals(original.event(), recovered.event());
        assertNotEquals(original.token(), recovered.token());
        assertFalse(publications.scheduleRetry(original));
        assertTrue(publications.markPublished(recovered));
        assertTrue(publications.claimNext().isEmpty());
    }

    @Test
    void uncertainSendDelaysRetryAndReusesEventIdentity() {
        UUID id = event(schedule(), CHECK_IN);
        var attempted = new ArrayList<AttendanceEventTransport.Event>();
        var worker = new AttendanceOutboxWorker(publications, event -> {
            attempted.add(event);
            if (attempted.size() == 1) {
                throw new IllegalStateException("Synthetic lost acknowledgment");
            }
            return true;
        });

        assertEquals(RETRY_SCHEDULED, worker.processNext());
        assertEquals(NO_EVENT, worker.processNext());
        jdbc.update("UPDATE attendance_outbox SET next_attempt_at = clock_timestamp() WHERE event_id = ?", id);
        assertEquals(PUBLISHED, worker.processNext());
        assertEquals(2, attempted.size());
        assertEquals(id, attempted.getFirst().id());
        assertEquals(attempted.getFirst(), attempted.getLast());
    }

    @Test
    void concurrentWorkersCannotClaimTheSameEvent() throws Exception {
        UUID id = event(schedule(), CHECK_IN);
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<java.util.Optional<AttendanceOutboxPublicationRepository.Claim>> poll = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return publications.claimNext();
            };
            var first = workers.submit(poll);
            var second = workers.submit(poll);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            var firstClaim = first.get(5, TimeUnit.SECONDS);
            var secondClaim = second.get(5, TimeUnit.SECONDS);
            assertNotEquals(firstClaim.isPresent(), secondClaim.isPresent());
            assertEquals(id, firstClaim.or(() -> secondClaim).orElseThrow().event().id());
        }
    }

    @Test
    void checkoutFromBeforeTheOutboxCanPublishWithoutACheckInEvent() {
        UUID id = event(schedule(), CHECK_OUT);
        var worker = new AttendanceOutboxWorker(publications, event -> {
            assertEquals(id, event.id());
            return true;
        });
        assertEquals(PUBLISHED, worker.processNext());
    }

    private UUID schedule() {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                WITH inserted AS (
                    INSERT INTO work_schedule (worker_id,
                        id, assignment_id, starts_at, ends_at, time_zone, status, created_at, updated_at
                    ) VALUES (gen_random_uuid(),?, ?, now(), now() + INTERVAL '1 hour', 'UTC', 'SCHEDULED', now(), now())
                    RETURNING id
                )
                INSERT INTO schedule_attendance (schedule_id, worker_identity, checked_in_at, checked_out_at)
                SELECT id, ?, now(), now() FROM inserted
                """, id, assignment, WORKER);
        return id;
    }

    private UUID event(UUID schedule, AttendanceAction action) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO attendance_outbox (
                    event_id, schedule_id, worker_identity, action, schedule_version, occurred_at
                ) VALUES (?, ?, ?, ?, 0, clock_timestamp())
                """, id, schedule, WORKER, action.name());
        return id;
    }
}