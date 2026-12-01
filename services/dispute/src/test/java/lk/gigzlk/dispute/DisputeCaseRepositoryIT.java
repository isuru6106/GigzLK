package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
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
class DisputeCaseRepositoryIT {

    @Autowired
    private DisputeCaseRepository repository;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final List<UUID> fixtures = new ArrayList<>();

    @BeforeEach
    void requireIsolatedDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            requireTestDatabase(connection);
        }
    }

    @AfterEach
    void removeOwnFixtures() throws SQLException {
        if (fixtures.isEmpty()) {
            return;
        }

        try (Connection connection = DriverManager.getConnection(
                requiredEnvironment("DISPUTE_DB_URL"),
                requiredEnvironment("DISPUTE_MIGRATION_USERNAME"),
                requiredEnvironment("DISPUTE_MIGRATION_PASSWORD"))) {

            requireTestDatabase(connection);
            connection.setAutoCommit(false);

            try {
                for (UUID caseId : fixtures) {
                    delete(connection,
                        "DELETE FROM dispute.dispute_outbox WHERE aggregate_id = ?",
                        caseId);
                    delete(connection,
                        "DELETE FROM dispute.dispute_history WHERE dispute_id = ?",
                        caseId);
                    delete(connection,
                        "DELETE FROM dispute.dispute_case WHERE id = ?",
                        caseId);
                }

                connection.commit();
            }
            catch (SQLException exception) {
                connection.rollback();
                throw exception;
            }
        }
    }

    @Test
    void openingPreservesReferencesAndCommitsMatchingRecords() {
        String assignment = " synthetic-assignment-" + UUID.randomUUID() + " ";
        UUID correlation = UUID.randomUUID();

        var opened = repository.openCase(
            assignment, "Synthetic-Actor", "SYNTHETIC_TEST",
            "Synthetic description", correlation
        );
        fixtures.add(opened.caseId());

        assertEquals(1L, opened.version());
        assertEquals("OPEN", opened.status());

        assertEquals(assignment, jdbc.queryForObject("""
            SELECT assignment_id FROM dispute.dispute_case WHERE id = ?
            """, String.class, opened.caseId()));

        assertEquals("Synthetic-Actor", jdbc.queryForObject("""
            SELECT opened_by_account_id
            FROM dispute.dispute_case WHERE id = ?
            """, String.class, opened.caseId()));

        assertMutation(opened, "OPEN_CASE", "DISPUTE_OPENED", correlation);
        assertCounts(opened.caseId(), 1);
    }

    @Test
    void startingReviewCommitsNextVersionAndMatchingEvent() {
        var opened = openFixture();
        UUID correlation = UUID.randomUUID();

        var reviewed = repository.startReview(
            opened.caseId(), 1L, "synthetic-admin", correlation
        );

        assertEquals(2L, reviewed.version());
        assertEquals("UNDER_REVIEW", reviewed.status());
        assertNotEquals(opened.eventId(), reviewed.eventId());

        assertMutation(
            reviewed, "START_REVIEW", "DISPUTE_REVIEW_STARTED", correlation
        );
        assertCounts(opened.caseId(), 2);
    }

    @Test
    void staleVersionWritesNothing() {
        var opened = openFixture();

        assertThrows(
            DisputeCaseRepository.CaseMutationConflictException.class,
            () -> repository.startReview(
                opened.caseId(), 2L, "synthetic-admin", UUID.randomUUID()
            )
        );

        assertState(opened.caseId(), "OPEN", 1L);
        assertCounts(opened.caseId(), 1);
    }

    @Test
    void repeatedReviewWithCurrentVersionIsRejectedByLifecycle() {
        var opened = openFixture();

        repository.startReview(
            opened.caseId(), 1L, "synthetic-admin", UUID.randomUUID()
        );

        assertThrows(
            DisputeCaseRepository.CaseMutationConflictException.class,
            () -> repository.startReview(
                opened.caseId(), 2L, "synthetic-admin", UUID.randomUUID()
            )
        );

        assertState(opened.caseId(), "UNDER_REVIEW", 2L);
        assertCounts(opened.caseId(), 2);
    }

    @Test
    void missingCaseProducesConflictWithoutRecords() {
        UUID missing = UUID.randomUUID();

        assertThrows(
            DisputeCaseRepository.CaseMutationConflictException.class,
            () -> repository.startReview(
                missing, 1L, "synthetic-admin", UUID.randomUUID()
            )
        );

        assertEquals(0, count("""
            SELECT count(*) FROM dispute.dispute_case WHERE id = ?
            """, missing));
        assertCounts(missing, 0);
    }

    @Test
    void failedEventInsertRollsBackOpeningAndHistory() {
        String assignment = "synthetic-failed-open-" + UUID.randomUUID();

        assertThrows(
            DataAccessResourceFailureException.class,
            () -> repositoryWithFailedEventInsert().openCase(
                assignment, "synthetic-actor", "SYNTHETIC_TEST",
                "Synthetic description", UUID.randomUUID()
            )
        );

        assertEquals(0, count("""
            SELECT count(*) FROM dispute.dispute_case WHERE assignment_id = ?
            """, assignment));
    }

    @Test
    void failedEventInsertRollsBackReviewAndHistory() {
        var opened = openFixture();

        assertThrows(
            DataAccessResourceFailureException.class,
            () -> repositoryWithFailedEventInsert().startReview(
                opened.caseId(), 1L, "synthetic-admin", UUID.randomUUID()
            )
        );

        assertState(opened.caseId(), "OPEN", 1L);
        assertCounts(opened.caseId(), 1);
    }

    @Test
    void concurrentReviewAttemptsCommitExactlyOneMutation() throws Exception {
        var opened = openFixture();
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);

        try {
            var first = executor.submit(() ->
                attemptReview(opened.caseId(), ready, start));
            var second = executor.submit(() ->
                attemptReview(opened.caseId(), ready, start));

            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();

            int successes = first.get(15, TimeUnit.SECONDS)
                + second.get(15, TimeUnit.SECONDS);

            assertEquals(1, successes);
            assertState(opened.caseId(), "UNDER_REVIEW", 2L);
            assertCounts(opened.caseId(), 2);
        }
        finally {
            start.countDown();
            executor.shutdownNow();
            assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
        }
    }

    private int attemptReview(
            UUID caseId, CountDownLatch ready, CountDownLatch start)
            throws InterruptedException {
        ready.countDown();

        if (!start.await(10, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent test start timed out");
        }

        try {
            repository.startReview(
                caseId, 1L, "synthetic-admin", UUID.randomUUID()
            );
            return 1;
        }
        catch (DisputeCaseRepository.CaseMutationConflictException exception) {
            return 0;
        }
    }

    private DisputeCaseRepository.MutationResult openFixture() {
        var result = repository.openCase(
            "synthetic-assignment-" + UUID.randomUUID(),
            "synthetic-actor",
            "SYNTHETIC_TEST",
            "Synthetic description",
            UUID.randomUUID()
        );

        fixtures.add(result.caseId());
        return result;
    }

    private DisputeCaseRepository repositoryWithFailedEventInsert() {
        // Real PostgreSQL transaction; only the final event write is
        // deliberately failed to verify rollback of preceding writes.
        JdbcTemplate failingJdbc = new JdbcTemplate(dataSource) {
            @Override
            public int update(String sql, Object... arguments) {
                if (sql.contains("INSERT INTO dispute.dispute_outbox")) {
                    throw new DataAccessResourceFailureException(
                        "Synthetic event-storage failure"
                    );
                }

                return super.update(sql, arguments);
            }
        };

        return new DisputeCaseRepository(failingJdbc, transactionManager);
    }

    private void assertMutation(
            DisputeCaseRepository.MutationResult result,
            String action,
            String eventType,
            UUID correlation) {

        assertState(result.caseId(), result.status(), result.version());

        assertEquals(1, count("""
            SELECT count(*)
            FROM dispute.dispute_history AS history
            JOIN dispute.dispute_outbox AS event
              ON event.event_id = history.event_id
             AND event.aggregate_id = history.dispute_id
             AND event.aggregate_version = history.case_version
            WHERE history.dispute_id = ?
              AND history.case_version = ?
              AND history.action = ?
              AND event.event_type = ?
              AND event.event_id = ?
              AND history.correlation_id = ?
              AND event.correlation_id = ?
              AND history.created_at = event.occurred_at
              AND event.schema_version = 1
            """,
            result.caseId(), result.version(), action, eventType,
            result.eventId(), correlation, correlation
        ));
    }

    private void assertState(UUID caseId, String status, long version) {
        assertEquals(1, count("""
            SELECT count(*) FROM dispute.dispute_case
            WHERE id = ? AND status = ? AND version = ?
            """, caseId, status, version));
    }

    private void assertCounts(UUID caseId, int expected) {
        assertEquals(expected, count("""
            SELECT count(*) FROM dispute.dispute_history WHERE dispute_id = ?
            """, caseId));

        assertEquals(expected, count("""
            SELECT count(*) FROM dispute.dispute_outbox WHERE aggregate_id = ?
            """, caseId));
    }

    private int count(String sql, Object... arguments) {
        return jdbc.queryForObject(sql, Integer.class, arguments);
    }

    private static void delete(
            Connection connection, String sql, UUID caseId)
            throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setObject(1, caseId);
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
            throw new IllegalStateException("Missing environment variable: " + name);
        }

        return value;
    }
}