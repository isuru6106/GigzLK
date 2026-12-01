package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("persistence")
class DisputeCasePersistenceIT {

    @Autowired
    private DataSource dataSource;

    @Test
    void completeCaseHistoryAndEventCommitTogether() throws SQLException {
        UUID caseId = UUID.randomUUID();
        UUID eventId = UUID.randomUUID();

        try {
            try (Connection connection = transaction()) {
                insertCase(connection, caseId);
                insertHistory(connection, caseId, eventId);
                insertEvent(connection, caseId, eventId);
                connection.commit();
            }

            assertCounts(caseId, 1, 1, 1);
        }
        finally {
            deleteFixture(caseId);
        }
    }

    @Test
    void explicitRollbackLeavesNoRecords() throws SQLException {
        UUID caseId = UUID.randomUUID();
        UUID eventId = UUID.randomUUID();

        try (Connection connection = transaction()) {
            insertCase(connection, caseId);
            insertHistory(connection, caseId, eventId);
            insertEvent(connection, caseId, eventId);
            connection.rollback();
        }

        assertCounts(caseId, 0, 0, 0);
    }

    @Test
    void caseWithoutHistoryCannotCommit() throws SQLException {
        UUID caseId = UUID.randomUUID();

        try (Connection connection = transaction()) {
            insertCase(connection, caseId);
            assertForeignKeyFailure(connection);
        }

        assertCounts(caseId, 0, 0, 0);
    }

    @Test
    void historyWithoutEventCannotCommit() throws SQLException {
        UUID caseId = UUID.randomUUID();

        try (Connection connection = transaction()) {
            insertCase(connection, caseId);
            insertHistory(connection, caseId, UUID.randomUUID());
            assertForeignKeyFailure(connection);
        }

        assertCounts(caseId, 0, 0, 0);
    }

    @Test
    void mismatchedHistoryAndEventCannotCommit() throws SQLException {
        UUID caseId = UUID.randomUUID();

        try (Connection connection = transaction()) {
            insertCase(connection, caseId);
            insertHistory(connection, caseId, UUID.randomUUID());
            insertEvent(connection, caseId, UUID.randomUUID());
            assertForeignKeyFailure(connection);
        }

        assertCounts(caseId, 0, 0, 0);
    }

    @Test
    void secondEventForSameCaseVersionIsRejected() throws SQLException {
        UUID caseId = UUID.randomUUID();
        UUID eventId = UUID.randomUUID();

        try (Connection connection = transaction()) {
            try {
                insertCase(connection, caseId);
                insertHistory(connection, caseId, eventId);
                insertEvent(connection, caseId, eventId);

                SQLException exception = assertThrows(
                    SQLException.class,
                    () -> insertEvent(connection, caseId, UUID.randomUUID())
                );

                assertEquals("23505", exception.getSQLState());
            }
            finally {
                connection.rollback();
            }
        }

        assertCounts(caseId, 0, 0, 0);
    }

    private Connection transaction() throws SQLException {
        Connection connection = dataSource.getConnection();

        try {
            checkTestDatabase(connection);
            connection.setAutoCommit(false);
            return connection;
        }
        catch (SQLException | RuntimeException exception) {
            connection.close();
            throw exception;
        }
    }

    private void insertCase(Connection connection, UUID caseId)
            throws SQLException {
        execute(connection, """
            INSERT INTO dispute.dispute_case (
                id, assignment_id, opened_by_account_id, reason_code,
                description, status, version, created_at, updated_at
            )
            VALUES (?, ?, ?, 'SYNTHETIC_TEST',
                    'Synthetic persistence fixture', 'OPEN', 1, now(), now())
            """, caseId, "synthetic-assignment-" + caseId, "synthetic-account");
    }

    private void insertHistory(
            Connection connection, UUID caseId, UUID eventId)
            throws SQLException {
        execute(connection, """
            INSERT INTO dispute.dispute_history (
                id, dispute_id, case_version, action, actor_account_id,
                correlation_id, event_id, created_at
            )
            VALUES (?, ?, 1, 'OPEN_CASE', 'synthetic-account', ?, ?, now())
            """, UUID.randomUUID(), caseId, caseId, eventId);
    }

    private void insertEvent(
            Connection connection, UUID caseId, UUID eventId)
            throws SQLException {
        execute(connection, """
            INSERT INTO dispute.dispute_outbox (
                event_id, aggregate_id, aggregate_version, event_type,
                schema_version, correlation_id, occurred_at
            )
            VALUES (?, ?, 1, 'DISPUTE_OPENED', 1, ?, now())
            """, eventId, caseId, caseId);
    }

    private void assertForeignKeyFailure(Connection connection)
            throws SQLException {
        try {
            SQLException exception = assertThrows(
                SQLException.class, connection::commit
            );

            assertEquals("23503", exception.getSQLState());
        }
        finally {
            connection.rollback();
        }
    }

    private void assertCounts(
            UUID caseId, int cases, int history, int events)
            throws SQLException {
        try (Connection connection = transaction()) {
            try {
                assertEquals(cases, count(connection,
                    "SELECT count(*) FROM dispute.dispute_case WHERE id = ?",
                    caseId));
                assertEquals(history, count(connection,
                    "SELECT count(*) FROM dispute.dispute_history WHERE dispute_id = ?",
                    caseId));
                assertEquals(events, count(connection,
                    "SELECT count(*) FROM dispute.dispute_outbox WHERE aggregate_id = ?",
                    caseId));
            }
            finally {
                connection.rollback();
            }
        }
    }

    private int count(Connection connection, String sql, UUID caseId)
            throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            statement.setObject(1, caseId);

            try (ResultSet result = statement.executeQuery()) {
                result.next();
                return result.getInt(1);
            }
        }
    }

    private void deleteFixture(UUID caseId) throws SQLException {
        // Test cleanup only. Runtime deliberately has no DELETE grants.
        try (Connection connection = DriverManager.getConnection(
                requiredEnvironment("DISPUTE_DB_URL"),
                requiredEnvironment("DISPUTE_MIGRATION_USERNAME"),
                requiredEnvironment("DISPUTE_MIGRATION_PASSWORD"))) {
            checkTestDatabase(connection);
            connection.setAutoCommit(false);

            try {
                execute(connection,
                    "DELETE FROM dispute.dispute_outbox WHERE aggregate_id = ?",
                    caseId);
                execute(connection,
                    "DELETE FROM dispute.dispute_history WHERE dispute_id = ?",
                    caseId);
                execute(connection,
                    "DELETE FROM dispute.dispute_case WHERE id = ?",
                    caseId);
                connection.commit();
            }
            catch (SQLException exception) {
                connection.rollback();
                throw exception;
            }
        }
    }

    private static void execute(
            Connection connection, String sql, Object... parameters)
            throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            for (int index = 0; index < parameters.length; index++) {
                statement.setObject(index + 1, parameters[index]);
            }

            statement.executeUpdate();
        }
    }

    private static void checkTestDatabase(Connection connection)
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