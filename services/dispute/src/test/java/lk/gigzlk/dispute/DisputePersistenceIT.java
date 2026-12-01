package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("persistence")
class DisputePersistenceIT {

    @Autowired
    private DataSource dataSource;

    @Test
    void runtimeConnectsWithRestrictedIdentity() throws SQLException {
        try (Connection connection = runtimeConnection();
             Statement statement = connection.createStatement();
             ResultSet result = statement.executeQuery("""
                 SELECT current_user,
                        current_database(),
                        rolsuper,
                        rolcreatedb,
                        rolcreaterole,
                        rolreplication,
                        rolbypassrls
                 FROM pg_roles
                 WHERE rolname = current_user
                 """)) {

            assertTrue(result.next());
            assertEquals("dispute_runtime", result.getString(1));
            assertEquals("gigzlk_dispute_test", result.getString(2));

            for (int column = 3; column <= 7; column++) {
                assertFalse(result.getBoolean(column));
            }
        }
    }

    @Test
    void runtimeCannotCreateTables() throws SQLException {
        assertPermissionDenied("""
            CREATE TABLE dispute.runtime_permission_probe_java (id integer)
            """);
    }

    @Test
    void runtimeCannotReadMigrationHistory() throws SQLException {
        assertPermissionDenied("""
            SELECT * FROM dispute.flyway_schema_history
            """);
    }

    @Test
    void runtimeCannotModifyMigrationHistory() throws SQLException {
        assertPermissionDenied("""
            UPDATE dispute.flyway_schema_history
            SET success = success
            WHERE false
            """);
    }

    @Test
    void runtimeCannotBecomeMigrator() throws SQLException {
        assertPermissionDenied("SET ROLE dispute_migrator");
    }

    @Test
    void migrationHistoryRecordsSuccessfulV1() throws SQLException {
        String url = requiredEnvironment("DISPUTE_DB_URL");

        if (!url.matches(
                "jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/gigzlk_dispute_test")) {
            throw new IllegalStateException(
                "Integration tests require the isolated loopback test database"
            );
        }

        try (Connection connection = DriverManager.getConnection(
                url,
                requiredEnvironment("DISPUTE_MIGRATION_USERNAME"),
                requiredEnvironment("DISPUTE_MIGRATION_PASSWORD"));
             Statement statement = connection.createStatement();
             ResultSet result = statement.executeQuery("""
                 SELECT count(*)
                 FROM dispute.flyway_schema_history
                 WHERE version = '1'
                   AND success = true
                   AND installed_by = 'dispute_migrator'
                 """)) {

            assertTrue(result.next());
            assertEquals(1L, result.getLong(1));
        }
    }

    private Connection runtimeConnection() throws SQLException {
        Connection connection = dataSource.getConnection();

        try {
            String url = connection.getMetaData().getURL();

            if (!url.matches(
                    "jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/gigzlk_dispute_test")) {
                throw new IllegalStateException(
                    "Integration tests require the isolated loopback test database"
                );
            }

            return connection;
        }
        catch (SQLException | RuntimeException exception) {
            connection.close();
            throw exception;
        }
    }

    private void assertPermissionDenied(String sql) throws SQLException {
        try (Connection connection = runtimeConnection()) {
            connection.setAutoCommit(false);

            try (Statement statement = connection.createStatement()) {
                SQLException exception = assertThrows(
                    SQLException.class,
                    () -> statement.execute(sql)
                );

                assertEquals("42501", exception.getSQLState());
            }
            finally {
                connection.rollback();
            }
        }
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);

        if (value == null || value.isBlank()) {
            throw new IllegalStateException(
                "Missing integration-test environment variable: " + name
            );
        }

        return value;
    }
}