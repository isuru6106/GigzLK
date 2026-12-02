package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT
)
@ActiveProfiles("persistence")
class DisputeRowLockAuthorizationIT {

    private final String assignmentId =
        "synthetic-row-lock-" + UUID.randomUUID();

    private final String callerScope =
        "synthetic-row-lock-caller-" + UUID.randomUUID();

    @Autowired
    private DataSource dataSource;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DisputeCaseRepository repository;

    @Autowired
    private DisputeIdempotentMutations mutations;

    @BeforeEach
    void requireIsolatedDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            assertIsolatedDatabase(connection);
        }
    }

    @AfterEach
    void removeOnlyThisTestsFixtures() throws SQLException {
        try (Connection connection = DriverManager.getConnection(
                requiredEnvironment("DISPUTE_DB_URL"),
                requiredEnvironment("DISPUTE_MIGRATION_USERNAME"),
                requiredEnvironment("DISPUTE_MIGRATION_PASSWORD"))) {

            assertIsolatedDatabase(connection);
            connection.setAutoCommit(false);

            try {
                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_idempotency
                    WHERE result_case_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """
                );

                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_outbox
                    WHERE aggregate_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """
                );

                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_history
                    WHERE dispute_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """
                );

                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_case
                    WHERE assignment_id = ?
                    """
                );

                connection.commit();
            }
            catch (SQLException exception) {
                connection.rollback();
                throw exception;
            }
        }
    }

    @Test
    void permissionRevokedDuringObservedRowWaitPreventsMutation()
            throws Exception {

        exerciseRowWait(true);
    }

    @Test
    void permissionRetainedAfterObservedRowWaitAllowsMutation()
            throws Exception {

        exerciseRowWait(false);
    }

    @Test
    void savedReviewReplaysWithoutWaitingForCaseRowOrNewAuthorization()
            throws Exception {

        UUID caseId = openFixture().caseId();
        UUID key = UUID.randomUUID();
        AtomicInteger checks = new AtomicInteger();

        DisputeCaseRepository.MutationResult original =
            mutations.startReview(
                callerScope,
                key,
                caseId,
                1L,
                "synthetic-reviewer",
                UUID.randomUUID(),
                () -> checks.incrementAndGet()
            );

        assertEquals(1, checks.get());

        ExecutorService executor = Executors.newSingleThreadExecutor();

        try (Connection blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);

            try {
                lockCase(blocker, caseId);

                Future<DisputeCaseRepository.MutationResult> replay =
                    executor.submit(() -> mutations.startReview(
                        callerScope,
                        key,
                        caseId,
                        1L,
                        "synthetic-reviewer",
                        UUID.randomUUID(),
                        () -> {
                            fail(
                                "Replay must not invoke new-mutation "
                                    + "authorization"
                            );
                        }
                    ));

                // The blocker still owns the case-row lock here.
                assertEquals(
                    original,
                    replay.get(3, TimeUnit.SECONDS)
                );

                assertEquals(1, checks.get());
            }
            finally {
                blocker.rollback();
            }
        }
        finally {
            stopExecutor(executor);
        }

        assertCaseState(caseId, "UNDER_REVIEW", 2L);
        assertRecordCounts(caseId, 2L, 1L);
    }

    private void exerciseRowWait(boolean revokePermission)
            throws Exception {

        UUID caseId = openFixture().caseId();
        UUID key = UUID.randomUUID();

        AtomicBoolean allowed = new AtomicBoolean(true);
        AtomicInteger checks = new AtomicInteger();

        ExecutorService executor = Executors.newSingleThreadExecutor();

        try (Connection blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);

            try {
                int blockerPid = lockCase(blocker, caseId);

                Future<DisputeCaseRepository.MutationResult> pending =
                    executor.submit(() -> mutations.startReview(
                        callerScope,
                        key,
                        caseId,
                        1L,
                        "synthetic-reviewer",
                        UUID.randomUUID(),
                        () -> {
                            // Synthetic mutable authority for this test.
                            // It is not a live authorization adapter.
                            checks.incrementAndGet();

                            if (!allowed.get()) {
                                throw new DisputeAuthorization
                                    .DeniedException();
                            }
                        }
                    ));

                awaitObservedWait(blockerPid, pending);

                // Authorization must not have run while the row is locked.
                assertEquals(0, checks.get());

                if (revokePermission) {
                    allowed.set(false);
                }

                blocker.rollback();

                if (revokePermission) {
                    ExecutionException failure = assertThrows(
                        ExecutionException.class,
                        () -> pending.get(10, TimeUnit.SECONDS)
                    );

                    assertInstanceOf(
                        DisputeAuthorization.DeniedException.class,
                        failure.getCause()
                    );
                }
                else {
                    DisputeCaseRepository.MutationResult result =
                        pending.get(10, TimeUnit.SECONDS);

                    assertEquals(caseId, result.caseId());
                    assertEquals("UNDER_REVIEW", result.status());
                    assertEquals(2L, result.version());
                }

                assertEquals(1, checks.get());
            }
            finally {
                blocker.rollback();
            }
        }
        finally {
            stopExecutor(executor);
        }

        if (revokePermission) {
            assertCaseState(caseId, "OPEN", 1L);
            assertRecordCounts(caseId, 1L, 0L);
        }
        else {
            assertCaseState(caseId, "UNDER_REVIEW", 2L);
            assertRecordCounts(caseId, 2L, 1L);
        }
    }

    private DisputeCaseRepository.MutationResult openFixture() {
        return repository.openCase(
            assignmentId,
            "synthetic-opener",
            "SYNTHETIC_TEST",
            "Synthetic row-lock authorization fixture.",
            UUID.randomUUID()
        );
    }

    private static int lockCase(
            Connection connection,
            UUID caseId) throws SQLException {

        int pid;

        try (PreparedStatement statement = connection.prepareStatement(
                "SELECT pg_backend_pid()");
                ResultSet result = statement.executeQuery()) {

            if (!result.next()) {
                throw new IllegalStateException(
                    "Could not identify blocking connection"
                );
            }

            pid = result.getInt(1);
        }

        try (PreparedStatement statement = connection.prepareStatement(
                """
                SELECT id
                FROM dispute.dispute_case
                WHERE id = ?
                FOR NO KEY UPDATE
                """)) {

            statement.setObject(1, caseId);

            try (ResultSet result = statement.executeQuery()) {
                assertTrue(result.next(), "Fixture case must exist");
            }
        }

        return pid;
    }

    private void awaitObservedWait(
            int blockerPid,
            Future<?> pending) throws Exception {

        long deadline = System.nanoTime()
            + TimeUnit.SECONDS.toNanos(3);

        while (System.nanoTime() < deadline) {
            Boolean waiting = jdbc.queryForObject(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM pg_locks waiting_lock
                    WHERE NOT waiting_lock.granted
                      AND waiting_lock.pid <> pg_backend_pid()
                      AND ? = ANY (
                          pg_blocking_pids(waiting_lock.pid)
                      )
                )
                """,
                Boolean.class,
                blockerPid
            );

            if (Boolean.TRUE.equals(waiting)) {
                return;
            }

            if (pending.isDone()) {
                pending.get();

                fail(
                    "Mutation completed before an actual row-lock "
                        + "wait was observed"
                );
            }

            Thread.sleep(20);
        }

        fail("Did not observe the expected PostgreSQL row-lock wait");
    }

    private void assertCaseState(
            UUID caseId,
            String expectedStatus,
            long expectedVersion) {

        String status = jdbc.queryForObject(
            """
            SELECT status
            FROM dispute.dispute_case
            WHERE id = ?
            """,
            String.class,
            caseId
        );

        Long version = jdbc.queryForObject(
            """
            SELECT version
            FROM dispute.dispute_case
            WHERE id = ?
            """,
            Long.class,
            caseId
        );

        assertEquals(expectedStatus, status);
        assertEquals(Long.valueOf(expectedVersion), version);
    }

    private void assertRecordCounts(
            UUID caseId,
            long expectedHistoryAndOutbox,
            long expectedIdempotency) {

        assertAll(
            () -> assertEquals(
                Long.valueOf(expectedHistoryAndOutbox),
                jdbc.queryForObject(
                    """
                    SELECT count(*)
                    FROM dispute.dispute_history
                    WHERE dispute_id = ?
                    """,
                    Long.class,
                    caseId
                )
            ),
            () -> assertEquals(
                Long.valueOf(expectedHistoryAndOutbox),
                jdbc.queryForObject(
                    """
                    SELECT count(*)
                    FROM dispute.dispute_outbox
                    WHERE aggregate_id = ?
                    """,
                    Long.class,
                    caseId
                )
            ),
            () -> assertEquals(
                Long.valueOf(expectedIdempotency),
                jdbc.queryForObject(
                    """
                    SELECT count(*)
                    FROM dispute.dispute_idempotency
                    WHERE result_case_id = ?
                    """,
                    Long.class,
                    caseId
                )
            )
        );
    }

    private void deleteFixtures(
            Connection connection,
            String sql) throws SQLException {

        try (PreparedStatement statement =
                connection.prepareStatement(sql)) {

            statement.setString(1, assignmentId);
            statement.executeUpdate();
        }
    }

    private static void stopExecutor(ExecutorService executor)
            throws InterruptedException {

        executor.shutdown();

        if (!executor.awaitTermination(10, TimeUnit.SECONDS)) {
            executor.shutdownNow();

            assertTrue(
                executor.awaitTermination(10, TimeUnit.SECONDS),
                "Test worker must terminate before fixture cleanup"
            );
        }
    }

    private static void assertIsolatedDatabase(
            Connection connection) throws SQLException {

        String url = connection.getMetaData().getURL();

        if (!url.matches(
                "jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/"
                    + "gigzlk_dispute_test")) {

            throw new IllegalStateException(
                "These tests require the isolated dispute test database"
            );
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);

        if (value == null || value.isBlank()) {
            throw new IllegalStateException(
                "Missing required test environment variable: " + name
            );
        }

        return value;
    }
}