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

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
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
                    """
                    DELETE FROM schedule_creation_request
                    WHERE schedule_id IN (
                        SELECT id FROM work_schedule
                        WHERE assignment_id = ?
                    )
                    """,
                    assignment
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
                transactionManager, new SyntheticSchedules.Authority()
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
                        SELECT count(*)
                        FROM schedule_creation_request r
                        JOIN work_schedule s ON s.id = r.schedule_id
                        WHERE s.assignment_id = ?
                        """,
                        Integer.class,
                        assignment
                )
        );
    }

    @Test
    void newCreationRequiresPermissionAndDenialLeavesNoRecords() {
        CreateScheduleCommand command = command(UUID.randomUUID());

        assertThrows(
                org.springframework.security.access.AccessDeniedException.class,
                () -> service.create(
                        command,
                        () -> { },
                        () -> {
                            throw new org.springframework.security.access
                                    .AccessDeniedException(
                                            "Synthetic creation denial"
                                    );
                        }
                )
        );

        assertCounts(0);
    }

    @Test
    void identicalReplaySkipsNewCreationPrerequisites() {
        CreateScheduleCommand command = command(UUID.randomUUID());
        UUID original = service.create(command);

        var attemptChecks = new java.util.concurrent.atomic.AtomicInteger();
        var creationChecks = new java.util.concurrent.atomic.AtomicInteger();

        UUID replay = service.create(
                command,
                () -> attemptChecks.incrementAndGet(),
                () -> {
                    creationChecks.incrementAndGet();
                    throw new org.springframework.security.access
                            .AccessDeniedException(
                                    "New creation is no longer permitted"
                            );
                }
        );

        assertEquals(original, replay);
        assertEquals(1, attemptChecks.get());
        assertEquals(0, creationChecks.get());
        assertCounts(1);
    }

    @Test
    void newRequestKeyStillRequiresCurrentCreationPermission() {
        CreateScheduleCommand original = command(UUID.randomUUID());
        service.create(original);

        CreateScheduleCommand anotherRequest = command(UUID.randomUUID());

        assertThrows(
                org.springframework.security.access.AccessDeniedException.class,
                () -> service.create(
                        anotherRequest,
                        () -> { },
                        () -> {
                            throw new org.springframework.security.access
                                    .AccessDeniedException(
                                            "Synthetic creation denial"
                                    );
                        }
                )
        );

        assertCounts(1);
    }
     @Test
    void disclosureDeniedAfterCommitRecoversWithOriginalRequestKey() {
        CreateScheduleCommand command = command(UUID.randomUUID());

        var disclose = new java.util.concurrent.atomic.AtomicBoolean(false);
        var allowCreation = new java.util.concurrent.atomic.AtomicBoolean(true);
        var creationChecks = new java.util.concurrent.atomic.AtomicInteger();
        var actualResult = new java.util.concurrent.atomic.AtomicReference<UUID>();

        // Synthetic authorization only; no live identity checks are claimed.
                ScheduleAuthorization authorization = new ScheduleAuthorization() {
                    @Override
                    public ScheduleVerifiedPrincipal verifyPrincipal(
                            CreateScheduleCommand attempt
                    ) {
                        return new ScheduleVerifiedPrincipal(
                                "synthetic-service",
                                caller
                        );
                    }

            @Override
            public void requireAuthorizedAttempt(CreateScheduleCommand attempt) {
                // Synthetic current-attempt permission.
            }
            @Override
            public void requireNewCreation(CreateScheduleCommand attempt) {
                creationChecks.incrementAndGet();

                if (!allowCreation.get()) {
                    throw new org.springframework.security.access
                            .AccessDeniedException("Synthetic creation denial");
                }
            }

            @Override
            public void requireResultDisclosure(
                    CreateScheduleCommand attempt,
                    UUID scheduleId
            ) {
                actualResult.set(scheduleId);

                if (!disclose.get()) {
                    throw new org.springframework.security.access
                            .AccessDeniedException("Synthetic disclosure denial");
                }
            }
        };

        var application = new ScheduleApplicationService(authorization, service);

        assertThrows(
                org.springframework.security.access.AccessDeniedException.class,
                () -> application.create(command)
        );

        // Disclosure failed, but creation already committed.
        assertCounts(1);
        UUID committedId = actualResult.get();
        assertNotNull(committedId);
        assertTrue(schedules.findById(committedId).isPresent());

        // Permit disclosure, while denying any NEW creation.
        disclose.set(true);
        allowCreation.set(false);

        UUID recoveredId = application.create(command);

        assertEquals(committedId, recoveredId);
        assertEquals(2, creationChecks.get());
        assertCounts(1);

        // A different key is a new operation and must still be denied.
        assertThrows(
                org.springframework.security.access.AccessDeniedException.class,
                () -> application.create(command(UUID.randomUUID()))
        );

        assertEquals(3, creationChecks.get());
        assertCounts(1);
    }
}