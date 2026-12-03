package lk.gigzlk.operations.scheduling;

import java.time.Instant;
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

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class ScheduleReminderTests {

    @Autowired private ScheduleReminderService reminders;
    @Autowired private ScheduleCancellationService cancellation;
    @Autowired private ScheduleReschedulingService rescheduling;
    @Autowired private WorkScheduleRepository schedules;
    @Autowired private JdbcTemplate jdbc;

    private final List<UUID> created = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        for (UUID id : created) {
            jdbc.update("DELETE FROM schedule_reminder_candidate WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM schedule_cancellation_request WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM schedule_rescheduling_request WHERE schedule_id = ?", id);
            jdbc.update("DELETE FROM work_schedule WHERE id = ?", id);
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

    private UUID schedule(Instant start, String zone) {
        UUID id = schedules.saveAndFlush(WorkSchedule.create(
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