package lk.gigzlk.operations.scheduling;

import java.sql.Connection;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ScheduleAuthorizationLockTests {

    @Autowired
    private ScheduleCreationService creation;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DataSource dataSource;

    private final String caller = "synthetic-" + UUID.randomUUID();
    private final String assignment = "synthetic-" + UUID.randomUUID();

    private final ScheduleVerifiedPrincipal principal =
            new ScheduleVerifiedPrincipal("synthetic-service", caller);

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
    void permissionRevokedDuringLockWaitPreventsCreation() throws Exception {
        verifyRevocationDuringWait(false);
    }

    @Test
    void permissionRevokedDuringLockWaitPreventsReplay() throws Exception {
        verifyRevocationDuringWait(true);
    }

    private void verifyRevocationDuringWait(boolean replay) throws Exception {
        CreateScheduleCommand command = new CreateScheduleCommand(
                principal.callerScope(),
                UUID.randomUUID(),
                assignment,
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );

        UUID originalId = replay ? creation.create(command) : null;

        // Synthetic permission source; no live authentication is claimed.
        AtomicBoolean allowed = new AtomicBoolean(true);
        AtomicInteger checks = new AtomicInteger();
        CountDownLatch firstCheck = new CountDownLatch(1);

        ScheduleAuthorization authorization = new ScheduleAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal verifyPrincipal(
                    CreateScheduleCommand attempt
            ) {
                return principal;
            }

            @Override
            public void requireAuthorizedAttempt(
                    CreateScheduleCommand attempt
            ) {
                checks.incrementAndGet();
                if (!allowed.get()) {
                    throw new AccessDeniedException("Synthetic revocation");
                }
                firstCheck.countDown();
            }
        };

        var application = new ScheduleApplicationService(
                authorization,
                creation
        );

        String lockKey = command.callerId().length()
                + ":" + command.callerId()
                + ":" + command.requestId();

        var executor = java.util.concurrent.Executors
                .newSingleThreadExecutor();

        try {
            try (Connection holder = dataSource.getConnection()) {
                holder.setAutoCommit(false);

                try {
                    int holderPid;

                    try (var statement = holder.createStatement();
                         var result = statement.executeQuery(
                                 "SELECT pg_backend_pid()"
                         )) {
                        assertTrue(result.next());
                        holderPid = result.getInt(1);
                    }

                    try (var statement = holder.prepareStatement(
                            """
                            SELECT pg_advisory_xact_lock(
                                hashtextextended(CAST(? AS text), 0)
                            )
                            """
                    )) {
                        statement.setString(1, lockKey);
                        statement.execute();
                    }

                    var result = executor.submit(
                            () -> application.create(command)
                    );

                    assertTrue(
                            firstCheck.await(5, TimeUnit.SECONDS),
                            "Initial authorization did not run"
                    );

                    awaitBlockedBy(holderPid);

                    // Revoke only after PostgreSQL confirms the lock wait.
                    allowed.set(false);
                    holder.rollback();

                    ExecutionException exception = assertThrows(
                            ExecutionException.class,
                            () -> result.get(10, TimeUnit.SECONDS)
                    );

                    assertInstanceOf(
                            AccessDeniedException.class,
                            exception.getCause()
                    );

                    assertEquals(2, checks.get());
                } finally {
                    // Always unblock the worker, even if an assertion fails.
                    holder.rollback();
                }
            }
        } finally {
            executor.shutdownNow();
            assertTrue(
                    executor.awaitTermination(35, TimeUnit.SECONDS),
                    "Worker did not stop"
            );
        }

        int expected = replay ? 1 : 0;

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

        if (replay) {
            // Internal inspection confirms that denial preserved the result.
            assertEquals(originalId, creation.create(command));
        }
    }

    private void awaitBlockedBy(int holderPid) throws Exception {
        long deadline = System.nanoTime()
                + TimeUnit.SECONDS.toNanos(5);

        while (System.nanoTime() < deadline) {
            Boolean blocked = jdbc.queryForObject(
                    """
                    SELECT EXISTS (
                        SELECT 1
                        FROM pg_locks
                        WHERE locktype = 'advisory'
                          AND NOT granted
                          AND ? = ANY(pg_blocking_pids(pid))
                    )
                    """,
                    Boolean.class,
                    holderPid
            );

            if (Boolean.TRUE.equals(blocked)) {
                return;
            }

            Thread.sleep(20);
        }

        fail("PostgreSQL did not report the expected advisory-lock wait");
    }
}