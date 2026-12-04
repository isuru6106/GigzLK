package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("persistence")
class DisputeIdempotencyIT {

    @Autowired
    private DisputeIdempotentMutations mutations;

    @Autowired
    private DisputeCaseRepository repository;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final String assignment =
        "synthetic-idempotency-" + UUID.randomUUID();

    private final String callerScope =
        "synthetic-caller-" + UUID.randomUUID();

    @BeforeEach
    void requireIsolatedDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            requireTestDatabase(connection);
        }
    }

    @AfterEach
    void removeOwnFixtures() throws SQLException {
        // Migration credentials are used only for synthetic test cleanup.
        try (Connection connection = DriverManager.getConnection(
                requiredEnvironment("DISPUTE_DB_URL"),
                requiredEnvironment("DISPUTE_MIGRATION_USERNAME"),
                requiredEnvironment("DISPUTE_MIGRATION_PASSWORD"))) {

            requireTestDatabase(connection);
            connection.setAutoCommit(false);

            try {
                delete(connection, """
                    DELETE FROM dispute.dispute_idempotency
                    WHERE result_case_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """);

                delete(connection, """
                    DELETE FROM dispute.dispute_response_request
                    WHERE dispute_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """);

                delete(connection, """
                    DELETE FROM dispute.dispute_outbox
                    WHERE aggregate_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """);

                delete(connection, """
                    DELETE FROM dispute.dispute_history
                    WHERE dispute_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """);

                delete(connection, """
                    DELETE FROM dispute.dispute_case
                    WHERE assignment_id = ?
                    """);

                connection.commit();
            }
            catch (SQLException exception) {
                connection.rollback();
                throw exception;
            }
        }
    }

    @Test
    void identicalOpeningReplaysDurableResultAcrossComponentInstances() {
        UUID key = UUID.randomUUID();
        var original = open(mutations, callerScope, key, "Synthetic description");

        // A separate Java instance must read the result from PostgreSQL.
        var anotherInstance = new DisputeIdempotentMutations(
            jdbc, repository, transactionManager
        );

        var replay = open(
            anotherInstance, callerScope, key, "Synthetic description"
        );

        assertEquals(original, replay);
        assertRows(1, 1, 1, 1);
    }

    @Test
    void identicalReviewReplaysOriginalResultAfterStateChanged() {
        var opened = open(
            mutations, callerScope, UUID.randomUUID(), "Synthetic description"
        );
        UUID reviewKey = UUID.randomUUID();

        var original = mutations.startReview(
            callerScope, reviewKey, opened.caseId(), 1L,
            "synthetic-admin", UUID.randomUUID()
        );

        var replay = mutations.startReview(
            callerScope, reviewKey, opened.caseId(), 1L,
            "synthetic-admin", UUID.randomUUID()
        );

        assertEquals(original, replay);
        assertEquals(2L, replay.version());
        assertEquals("UNDER_REVIEW", replay.status());
        assertRows(1, 2, 2, 2);
    }

    @Test
    void changedDescriptionUnderSameKeyConflicts() {
        UUID key = UUID.randomUUID();
        open(mutations, callerScope, key, "Original description");

        assertThrows(
            DisputeIdempotentMutations.IdempotencyConflictException.class,
            () -> open(mutations, callerScope, key, "Changed description")
        );

        assertRows(1, 1, 1, 1);
    }

    @Test
    void changedTargetUnderSameKeyConflicts() {
        UUID key = UUID.randomUUID();
        open(mutations, callerScope, key, "Synthetic description");

        assertThrows(
            DisputeIdempotentMutations.IdempotencyConflictException.class,
            () -> mutations.openCase(
                callerScope, key, assignment + "-changed",
                "synthetic-actor", "SYNTHETIC_TEST",
                "Synthetic description", UUID.randomUUID()
            )
        );

        assertEquals(0, count("""
            SELECT count(*) FROM dispute.dispute_case
            WHERE assignment_id = ?
            """, assignment + "-changed"));

        assertRows(1, 1, 1, 1);
    }

    @Test
    void changedActorUnderSameScopedKeyConflicts() {
        UUID key = UUID.randomUUID();
        open(mutations, callerScope, key, "Synthetic description");

        assertThrows(
            DisputeIdempotentMutations.IdempotencyConflictException.class,
            () -> mutations.openCase(
                callerScope, key, assignment,
                "different-actor", "SYNTHETIC_TEST",
                "Synthetic description", UUID.randomUUID()
            )
        );

        assertRows(1, 1, 1, 1);
    }

    @Test
    void sameKeyInDifferentCallerScopesIsIndependent() {
        UUID key = UUID.randomUUID();

        var first = open(
            mutations, callerScope, key, "Synthetic description"
        );
        var second = open(
            mutations, callerScope + "-other", key, "Synthetic description"
        );

        assertNotEquals(first.caseId(), second.caseId());
        assertRows(2, 2, 2, 2);
    }

    @Test
    void sameKeyInDifferentOperationsIsIndependent() {
        UUID key = UUID.randomUUID();

        var opened = open(
            mutations, callerScope, key, "Synthetic description"
        );

        var reviewed = mutations.startReview(
            callerScope, key, opened.caseId(), 1L,
            "synthetic-admin", UUID.randomUUID()
        );

        assertEquals(opened.caseId(), reviewed.caseId());
        assertEquals(2L, reviewed.version());
        assertRows(1, 2, 2, 2);
    }

    @Test
    void concurrentIdenticalOpeningsReturnSameCommittedResult()
            throws Exception {
        UUID key = UUID.randomUUID();
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);

        try {
            var first = executor.submit(() ->
                concurrentOpen(key, ready, start));
            var second = executor.submit(() ->
                concurrentOpen(key, ready, start));

            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();

            var firstResult = first.get(20, TimeUnit.SECONDS);
            var secondResult = second.get(20, TimeUnit.SECONDS);

            assertEquals(firstResult, secondResult);
            assertRows(1, 1, 1, 1);
        }
        finally {
            start.countDown();
            executor.shutdownNow();
            assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
        }
    }

    @Test
    void failedResultInsertRollsBackMutationAndAllowsSameKeyRetry() {
        UUID key = UUID.randomUUID();

        JdbcTemplate failingJdbc = new JdbcTemplate(dataSource) {
            @Override
            public int update(String sql, Object... arguments) {
                if (sql.contains("INSERT INTO dispute.dispute_idempotency")) {
                    throw new DataAccessResourceFailureException(
                        "Synthetic saved-result failure"
                    );
                }

                return super.update(sql, arguments);
            }
        };

        var failingMutations = new DisputeIdempotentMutations(
            failingJdbc, repository, transactionManager
        );

        assertThrows(
            DataAccessResourceFailureException.class,
            () -> open(
                failingMutations, callerScope, key, "Synthetic description"
            )
        );

        assertRows(0, 0, 0, 0);
        assertEquals(0, savedKeyCount(key, "OPEN_CASE"));

        var recovered = open(
            mutations, callerScope, key, "Synthetic description"
        );
        var replay = open(
            mutations, callerScope, key, "Synthetic description"
        );

        assertEquals(recovered, replay);
        assertRows(1, 1, 1, 1);
    }

    @Test
    void rejectedMutationDoesNotStoreSuccessfulRetryResult() {
        UUID key = UUID.randomUUID();

        assertThrows(
            DisputeCaseRepository.CaseMutationConflictException.class,
            () -> mutations.startReview(
                callerScope, key, UUID.randomUUID(), 1L,
                "synthetic-admin", UUID.randomUUID()
            )
        );

        assertEquals(0, savedKeyCount(key, "START_REVIEW"));
        assertRows(0, 0, 0, 0);
    }

    private DisputeCaseRepository.MutationResult concurrentOpen(
            UUID key, CountDownLatch ready, CountDownLatch start)
            throws InterruptedException {

        ready.countDown();

        if (!start.await(10, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent test start timed out");
        }

        return open(mutations, callerScope, key, "Synthetic description");
    }

    private DisputeCaseRepository.MutationResult open(
            DisputeIdempotentMutations component,
            String scope,
            UUID key,
            String description) {

        return component.openCase(
            scope, key, assignment, "synthetic-actor",
            "SYNTHETIC_TEST", description, UUID.randomUUID()
        );
    }


    @Test
    void responseRequestReplaysWithoutDuplicatingRecords() {
        var opened = open(mutations, callerScope, UUID.randomUUID(), "Synthetic description");
        var review = repository.startReview(opened.caseId(), 1, "admin", UUID.randomUUID());
        UUID key = UUID.randomUUID();
        var result = request(review.caseId(), 2, key, "recipient", () -> { });
        assertEquals("AWAITING_RESPONSE", result.status());
        assertEquals(3, result.version());
        assertEquals(result, request(review.caseId(), 2, key, "recipient",
            () -> { throw new AssertionError("Replay applied a new mutation"); }));
        assertEquals(1, count("""
            SELECT count(*) FROM dispute.dispute_response_request
            WHERE dispute_id = ? AND id = ? AND requested_account_id = 'recipient'
            """, result.caseId(), result.eventId()));
        assertEquals(1, savedKeyCount(key, "REQUEST_RESPONSE"));
        assertThrows(DisputeIdempotentMutations.IdempotencyConflictException.class,
            () -> request(review.caseId(), 2, key, "other", () -> { }));
        assertRows(1, 3, 3, 2);
    }

    @Test
    void responseRequestRejectsWrongStateAndStaleVersion() {
        var opened = open(mutations, callerScope, UUID.randomUUID(), "Synthetic description");
        assertThrows(DisputeCaseRepository.CaseMutationConflictException.class,
            () -> request(opened.caseId(), 1, UUID.randomUUID(), "recipient", () -> { }));
        repository.startReview(opened.caseId(), 1, "admin", UUID.randomUUID());
        assertThrows(DisputeCaseRepository.CaseMutationConflictException.class,
            () -> request(opened.caseId(), 1, UUID.randomUUID(), "recipient", () -> { }));
        assertRows(1, 2, 2, 1);
    }

    @Test
    void responseRequestDenialLeavesKeyReusable() {
        var opened = open(mutations, callerScope, UUID.randomUUID(), "Synthetic description");
        repository.startReview(opened.caseId(), 1, "admin", UUID.randomUUID());
        UUID key = UUID.randomUUID();
        assertThrows(DisputeAuthorization.DeniedException.class,
            () -> request(opened.caseId(), 2, key, "recipient",
                () -> { throw new DisputeAuthorization.DeniedException(); }));
        assertEquals(0, savedKeyCount(key, "REQUEST_RESPONSE"));
        assertRows(1, 2, 2, 1);
        assertEquals(3, request(opened.caseId(), 2, key, "recipient", () -> { }).version());
    }


    @Test
    void responseRequestSavedResultFailureRollsBackAllWrites() {
        var opened = open(mutations, callerScope, UUID.randomUUID(), "Synthetic description");
        repository.startReview(opened.caseId(), 1, "admin", UUID.randomUUID());
        JdbcTemplate failingJdbc = new JdbcTemplate(dataSource) {
            @Override
            public int update(String sql, Object... arguments) {
                if (sql.contains("INSERT INTO dispute.dispute_idempotency")) {
                    throw new DataAccessResourceFailureException("Synthetic saved-result failure");
                }
                return super.update(sql, arguments);
            }
        };
        var failing = new DisputeIdempotentMutations(failingJdbc, repository, transactionManager);
        UUID key = UUID.randomUUID();
        assertThrows(DataAccessResourceFailureException.class,
            () -> failing.requestResponse(callerScope, key, opened.caseId(), 2,
                "admin", "recipient", UUID.randomUUID(), () -> { }));
        assertRows(1, 2, 2, 1);
        assertEquals(0, count("SELECT count(*) FROM dispute.dispute_response_request WHERE dispute_id = ?", opened.caseId()));
        assertEquals(3, request(opened.caseId(), 2, key, "recipient", () -> { }).version());
    }

    @Test
    void concurrentResponseRequestsCommitOnlyOneTransition() throws Exception {
        var opened = open(mutations, callerScope, UUID.randomUUID(), "Synthetic description");
        repository.startReview(opened.caseId(), 1, "admin", UUID.randomUUID());
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Boolean> attempt = () -> {
                assertTrue(start.await(10, TimeUnit.SECONDS));
                try {
                    request(opened.caseId(), 2, UUID.randomUUID(), "recipient", () -> { });
                    return true;
                }
                catch (DisputeCaseRepository.CaseMutationConflictException conflict) {
                    return false;
                }
            };
            var first = executor.submit(attempt);
            var second = executor.submit(attempt);
            start.countDown();
            assertNotEquals(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
        }
        assertEquals(1, count("SELECT count(*) FROM dispute.dispute_response_request WHERE dispute_id = ?", opened.caseId()));
        assertRows(1, 3, 3, 2);
    }

    private DisputeCaseRepository.MutationResult request(
            UUID caseId, long version, UUID key, String recipient, Runnable authorize) {

        return mutations.requestResponse(
            callerScope, key, caseId, version, "admin", recipient,
            UUID.randomUUID(), authorize
        );
    }

    private int savedKeyCount(UUID key, String operation) {
        return count("""
            SELECT count(*) FROM dispute.dispute_idempotency
            WHERE caller_scope = ?
              AND operation = ?
              AND idempotency_key = ?
            """, callerScope, operation, key);
    }

    private void assertRows(
            int cases, int history, int events, int savedResults) {

        assertEquals(cases, count("""
            SELECT count(*) FROM dispute.dispute_case
            WHERE assignment_id = ?
            """, assignment));

        assertEquals(history, count("""
            SELECT count(*) FROM dispute.dispute_history
            WHERE dispute_id IN (
                SELECT id FROM dispute.dispute_case
                WHERE assignment_id = ?
            )
            """, assignment));

        assertEquals(events, count("""
            SELECT count(*) FROM dispute.dispute_outbox
            WHERE aggregate_id IN (
                SELECT id FROM dispute.dispute_case
                WHERE assignment_id = ?
            )
            """, assignment));

        assertEquals(savedResults, count("""
            SELECT count(*) FROM dispute.dispute_idempotency
            WHERE result_case_id IN (
                SELECT id FROM dispute.dispute_case
                WHERE assignment_id = ?
            )
            """, assignment));
    }

    private int count(String sql, Object... arguments) {
        return jdbc.queryForObject(sql, Integer.class, arguments);
    }

    private void delete(Connection connection, String sql)
            throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setString(1, assignment);
            statement.executeUpdate();
        }
    }

    private static void requireTestDatabase(Connection connection)
            throws SQLException {
        if (!connection.getMetaData().getURL().matches(
                "jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/gigzlk_dispute_test")) {
            throw new IllegalStateException(
                "Requires the isolated loopback test database"
            );
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);

        if (value == null || value.isBlank()) {
            throw new IllegalStateException(
                "Missing environment variable: " + name
            );
        }

        return value;
    }
}