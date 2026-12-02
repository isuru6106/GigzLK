package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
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
class ScheduleCreationServiceTests {

    @Autowired
    private ScheduleCreationService service;

    @Autowired
    private WorkScheduleRepository schedules;

    @Autowired
    private JdbcTemplate jdbc;

    private final String caller = "synthetic-" + UUID.randomUUID();
    private final String assignment = "synthetic-" + UUID.randomUUID();

    @AfterEach
    void cleanUp() {
        jdbc.update(
                "DELETE FROM schedule_creation_request WHERE caller_id = ?",
                caller
        );
        jdbc.update(
                "DELETE FROM work_schedule WHERE assignment_id = ?",
                assignment
        );
    }

    @Test
    void createsScheduleAndRequestTogether() {
        CreateScheduleCommand command = command(UUID.randomUUID());
        UUID id = service.create(command);

        WorkSchedule stored = schedules.findById(id).orElseThrow();

        assertAll(
                () -> assertEquals(assignment, stored.getAssignmentId()),
                () -> assertEquals(command.startsAt(), stored.getStartsAt()),
                () -> assertEquals(command.endsAt(), stored.getEndsAt()),
                () -> assertEquals("Asia/Colombo", stored.getTimeZone()),
                () -> assertEquals(
                        WorkSchedule.Status.SCHEDULED,
                        stored.getStatus()
                ),
                () -> assertEquals(
                        ScheduleCreationFingerprint.calculate(command),
                        jdbc.queryForObject(
                                """
                                SELECT request_fingerprint
                                FROM schedule_creation_request
                                WHERE caller_id = ? AND request_id = ?
                                """,
                                String.class,
                                caller,
                                command.requestId()
                        )
                )
        );
    }

    @Test
    void identicalRetryReturnsSameIdWithoutAnotherSchedule() {
        CreateScheduleCommand command = command(UUID.randomUUID());

        UUID first = service.create(command);
        UUID retry = service.create(command);

        assertEquals(first, retry);
        assertCounts(1);
    }

    @Test
    void changedPayloadForSameRequestIsRejected() {
        CreateScheduleCommand original = command(UUID.randomUUID());
        UUID id = service.create(original);

        CreateScheduleCommand changed = new CreateScheduleCommand(
                caller,
                original.requestId(),
                assignment,
                original.startsAt(),
                original.endsAt().plusSeconds(60),
                original.timeZone()
        );

        assertThrows(
                ScheduleCreationService.RequestConflictException.class,
                () -> service.create(changed)
        );

        assertEquals(id, service.create(original));
        assertCounts(1);
    }

    @Test
    void concurrentIdenticalRequestsCreateOneSchedule() throws Exception {
        CreateScheduleCommand command = command(UUID.randomUUID());
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);

        Callable<UUID> task = () -> {
            ready.countDown();
            if (!start.await(10, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Start signal timed out");
            }
            return service.create(command);
        };

        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(task);
            var second = executor.submit(task);

            try {
                assertTrue(ready.await(10, TimeUnit.SECONDS));
            } finally {
                start.countDown();
            }

            assertEquals(
                    first.get(40, TimeUnit.SECONDS),
                    second.get(40, TimeUnit.SECONDS)
            );
        }

        assertCounts(1);
    }

    @Test
    void requestInsertFailureRollsBackTheNewSchedule() {
        // A narrow spy fails the request INSERT after the schedule is flushed.
        JdbcTemplate failingJdbc = org.mockito.Mockito.spy(jdbc);

        org.mockito.Mockito.doThrow(
                new org.springframework.dao.DataIntegrityViolationException(
                        "Synthetic request insert failure"
                )
        ).when(failingJdbc).update(
                org.mockito.ArgumentMatchers.contains(
                        "INSERT INTO schedule_creation_request"
                ),
                org.mockito.ArgumentMatchers.any(Object[].class)
        );

        ScheduleCreationService failingService = new ScheduleCreationService(
                schedules,
                failingJdbc,
                transactionManager
        );

        assertThrows(
                org.springframework.dao.DataIntegrityViolationException.class,
                () -> failingService.create(command(UUID.randomUUID()))
        );

        assertCounts(0);
    }

    @Autowired
    private org.springframework.transaction.PlatformTransactionManager
            transactionManager;

    private CreateScheduleCommand command(UUID requestId) {
        return new CreateScheduleCommand(
                caller,
                requestId,
                assignment,
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );
    }

    private void assertCounts(int expected) {
        assertEquals(
                expected,
                jdbc.queryForObject(
                        """
                        SELECT count(*) FROM work_schedule
                        WHERE assignment_id = ?
                        """,
                        Integer.class,
                        assignment
                )
        );

        assertEquals(
                expected,
                jdbc.queryForObject(
                        """
                        SELECT count(*) FROM schedule_creation_request
                        WHERE caller_id = ?
                        """,
                        Integer.class,
                        caller
                )
        );
    }
}