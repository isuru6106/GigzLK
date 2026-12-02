package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.UUID;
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
class DisputePrincipalScopeIT {

    private final String assignmentId =
        "synthetic-principal-scope-" + UUID.randomUUID();

    @Autowired
    private DataSource dataSource;

    @Autowired
    private JdbcTemplate jdbc;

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
    void independentlyReconstructedScopeReplaysOriginalResult() {
        UUID operationKey = UUID.randomUUID();
        AtomicInteger newMutationChecks = new AtomicInteger();

        String originalScope = DisputePrincipalScope.encode(
            "synthetic-service",
            "synthetic-account"
        );

        DisputeCaseRepository.MutationResult original = open(
            originalScope,
            operationKey,
            "synthetic-account",
            newMutationChecks
        );

        String reconstructedScope = DisputePrincipalScope.encode(
            new String("synthetic-service"),
            new String("synthetic-account")
        );

        DisputeCaseRepository.MutationResult replay = open(
            reconstructedScope,
            operationKey,
            "synthetic-account",
            newMutationChecks
        );

        assertEquals(original, replay);
        assertEquals(1, newMutationChecks.get());
        assertFixtureCounts(1L);
    }

    @Test
    void differentServicesHaveSeparateOperationKeyNamespaces() {
        UUID operationKey = UUID.randomUUID();
        AtomicInteger newMutationChecks = new AtomicInteger();

        DisputeCaseRepository.MutationResult first = open(
            DisputePrincipalScope.encode(
                "synthetic-service-a",
                "synthetic-account"
            ),
            operationKey,
            "synthetic-account",
            newMutationChecks
        );

        DisputeCaseRepository.MutationResult second = open(
            DisputePrincipalScope.encode(
                "synthetic-service-b",
                "synthetic-account"
            ),
            operationKey,
            "synthetic-account",
            newMutationChecks
        );

        assertNotEquals(first.caseId(), second.caseId());
        assertNotEquals(first.eventId(), second.eventId());
        assertEquals(2, newMutationChecks.get());
        assertFixtureCounts(2L);
    }

    @Test
    void differentAccountsHaveSeparateOperationKeyNamespaces() {
        UUID operationKey = UUID.randomUUID();
        AtomicInteger newMutationChecks = new AtomicInteger();

        DisputeCaseRepository.MutationResult first = open(
            DisputePrincipalScope.encode(
                "synthetic-service",
                "synthetic-account-a"
            ),
            operationKey,
            "synthetic-account-a",
            newMutationChecks
        );

        DisputeCaseRepository.MutationResult second = open(
            DisputePrincipalScope.encode(
                "synthetic-service",
                "synthetic-account-b"
            ),
            operationKey,
            "synthetic-account-b",
            newMutationChecks
        );

        assertNotEquals(first.caseId(), second.caseId());
        assertNotEquals(first.eventId(), second.eventId());
        assertEquals(2, newMutationChecks.get());
        assertFixtureCounts(2L);
    }

    private DisputeCaseRepository.MutationResult open(
            String scope,
            UUID operationKey,
            String accountId,
            AtomicInteger newMutationChecks) {

        // Synthetic identities and callback only.
        // This fixture does not validate live authority or sessions.
        return mutations.openCase(
            scope,
            operationKey,
            assignmentId,
            accountId,
            "SYNTHETIC_TEST",
            "Synthetic principal scope persistence fixture.",
            UUID.randomUUID(),
            () -> newMutationChecks.incrementAndGet()
        );
    }

    private void assertFixtureCounts(long expected) {
        assertAll(
            () -> assertEquals(
                expected,
                count("""
                    SELECT count(*)
                    FROM dispute.dispute_case
                    WHERE assignment_id = ?
                    """)
            ),
            () -> assertEquals(
                expected,
                count("""
                    SELECT count(*)
                    FROM dispute.dispute_history
                    WHERE dispute_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """)
            ),
            () -> assertEquals(
                expected,
                count("""
                    SELECT count(*)
                    FROM dispute.dispute_outbox
                    WHERE aggregate_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """)
            ),
            () -> assertEquals(
                expected,
                count("""
                    SELECT count(*)
                    FROM dispute.dispute_idempotency
                    WHERE result_case_id IN (
                        SELECT id FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """)
            )
        );
    }

    private long count(String sql) {
        Long result = jdbc.queryForObject(
            sql,
            Long.class,
            assignmentId
        );

        assertNotNull(result);
        return result;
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