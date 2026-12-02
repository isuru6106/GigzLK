package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.UUID;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("persistence")
class DisputeAuthorizationIT {

    @Autowired
    private DisputeIdempotentMutations mutations;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private DisputeCaseApplicationService defaultService;

    private final String assignment =
        "synthetic-authorization-" + UUID.randomUUID();

    private final String callerScope =
        "synthetic-authorization-caller-" + UUID.randomUUID();

    private final DisputeAuthorization.ProofReference proof =
        new DisputeAuthorization.ProofReference(UUID.randomUUID());

    private TestOnlyAuthorization authorization;
    private DisputeCaseApplicationService service;

    @BeforeEach
    void setUp() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            requireTestDatabase(connection);
        }

        authorization = new TestOnlyAuthorization();
        service = new DisputeCaseApplicationService(
            authorization, mutations
        );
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
    void deniedOpeningCreatesNoRecords() {
        UUID key = UUID.randomUUID();
        authorization.denyAttempt = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> open(service, key)
        );

        assertRows(0, 0, 0, 0);
        assertEquals(0, savedKeyCount(key, "OPEN_CASE"));
        assertEquals(0, authorization.resultChecks);
    }

    @Test
    void unavailableContextCreatesNoRecords() {
        UUID key = UUID.randomUUID();
        authorization.attemptUnavailable = true;

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> open(service, key)
        );

        assertRows(0, 0, 0, 0);
        assertEquals(0, savedKeyCount(key, "OPEN_CASE"));
    }

    @Test
    void defaultSpringAdapterPreventsMutation() {
        UUID key = UUID.randomUUID();

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> open(defaultService, key)
        );

        assertRows(0, 0, 0, 0);
    }

    @Test
    void revokedAuthorizationBlocksSavedOpeningReplay() {
        UUID key = UUID.randomUUID();
        var original = open(service, key);

        authorization.denyAttempt = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> open(service, key)
        );

        assertRows(1, 1, 1, 1);
        assertEquals(1, authorization.resultChecks);

        // Explicitly restore the synthetic permission for this test only.
        authorization.denyAttempt = false;

        assertEquals(original, open(service, key));
        assertRows(1, 1, 1, 1);
    }

    @Test
    void disclosureFailureLeavesCommittedOpeningAndSameKeyRecovers() {
        UUID key = UUID.randomUUID();
        authorization.resultUnavailable = true;

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> open(service, key)
        );

        assertRows(1, 1, 1, 1);

        var committed = savedResult(key, "OPEN_CASE");

        authorization.resultUnavailable = false;

        // A separate application-service instance reads the durable result.
        var anotherInstance = new DisputeCaseApplicationService(
            authorization, mutations
        );

        assertEquals(committed, open(anotherInstance, key));
        assertRows(1, 1, 1, 1);
        assertEquals(2, authorization.resultChecks);
    }

    @Test
    void currentDisclosureDenialBlocksSavedResult() {
        UUID key = UUID.randomUUID();
        var original = open(service, key);

        authorization.denyResult = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> open(service, key)
        );

        assertRows(1, 1, 1, 1);

        authorization.denyResult = false;

        assertEquals(original, open(service, key));
        assertRows(1, 1, 1, 1);
    }

    @Test
    void deniedReviewLeavesCaseOpenAndStoresNoReviewResult() {
        var opened = open(service, UUID.randomUUID());
        UUID reviewKey = UUID.randomUUID();

        authorization.denyAttempt = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> review(opened.caseId(), reviewKey)
        );

        assertEquals("OPEN", status(opened.caseId()));
        assertEquals(0, savedKeyCount(reviewKey, "START_REVIEW"));
        assertRows(1, 1, 1, 1);
    }

    @Test
    void reviewDisclosureFailureRecoversOriginalVersionWithoutNewEvent() {
        var opened = open(service, UUID.randomUUID());
        UUID reviewKey = UUID.randomUUID();

        authorization.resultUnavailable = true;

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> review(opened.caseId(), reviewKey)
        );

        assertEquals("UNDER_REVIEW", status(opened.caseId()));
        assertRows(1, 2, 2, 2);

        var committed = savedResult(reviewKey, "START_REVIEW");
        assertEquals(2L, committed.version());

        authorization.resultUnavailable = false;

        // Reuse the original expected version and key.
        assertEquals(committed, review(opened.caseId(), reviewKey));
        assertRows(1, 2, 2, 2);
    }

    @Test
    void revokedReviewPermissionBlocksReplayAfterTransition() {
        var opened = open(service, UUID.randomUUID());
        UUID reviewKey = UUID.randomUUID();

        var original = review(opened.caseId(), reviewKey);

        authorization.denyAttempt = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> review(opened.caseId(), reviewKey)
        );

        assertRows(1, 2, 2, 2);

        authorization.denyAttempt = false;

        assertEquals(original, review(opened.caseId(), reviewKey));
        assertRows(1, 2, 2, 2);
    }

    private DisputeCaseRepository.MutationResult open(
            DisputeCaseApplicationService component, UUID key) {

        return component.openCase(
            proof,
            key,
            assignment,
            "SYNTHETIC_TEST",
            "Synthetic authorization integration test",
            UUID.randomUUID()
        );
    }

    private DisputeCaseRepository.MutationResult review(
            UUID caseId, UUID key) {

        return service.startReview(
            proof, key, caseId, 1L, UUID.randomUUID()
        );
    }

    private DisputeCaseRepository.MutationResult savedResult(
            UUID key, String operation) {

        return jdbc.queryForObject("""
            SELECT result_case_id,
                   result_case_version,
                   result_status,
                   result_event_id
            FROM dispute.dispute_idempotency
            WHERE caller_scope = ?
              AND operation = ?
              AND idempotency_key = ?
            """,
            (result, rowNumber) ->
                new DisputeCaseRepository.MutationResult(
                    result.getObject("result_case_id", UUID.class),
                    result.getLong("result_case_version"),
                    result.getString("result_status"),
                    result.getObject("result_event_id", UUID.class)
                ),
            callerScope, operation, key
        );
    }

    private String status(UUID caseId) {
        return jdbc.queryForObject("""
            SELECT status FROM dispute.dispute_case WHERE id = ?
            """, String.class, caseId);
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

    /**
     * Synthetic test double only.
     *
     * No Spring bean, external authentication or real eligibility/MFA policy.
     * Mutable flags simulate permission changes between sequential calls.
     */
    private final class TestOnlyAuthorization
            implements DisputeAuthorization {

        private final AuthorizedCaller caller = new AuthorizedCaller(
            callerScope, "synthetic-authorized-account"
        );

        private boolean denyAttempt;
        private boolean attemptUnavailable;
        private boolean denyResult;
        private boolean resultUnavailable;
        private int resultChecks;

        @Override
        public AuthorizedCaller authorizeAttempt(
                ProofReference suppliedProof,
                Operation operation,
                String targetId) {

            if (attemptUnavailable) {
                throw new UnavailableException();
            }

            if (denyAttempt || suppliedProof != proof) {
                throw new DeniedException();
            }

            if (operation == Operation.OPEN_CASE) {
                if (!assignment.equals(targetId)) {
                    throw new DeniedException();
                }
            }
            else if (operation == Operation.START_REVIEW) {
                requireOwnedCase(UUID.fromString(targetId));
            }
            else {
                throw new DeniedException();
            }

            return caller;
        }

        @Override
        public void authorizeResult(
                ProofReference suppliedProof,
                Operation operation,
                String targetId,
                AuthorizedCaller suppliedCaller,
                UUID resultCaseId) {

            resultChecks++;

            AuthorizedCaller current = authorizeAttempt(
                suppliedProof, operation, targetId
            );

            if (!current.callerScope().equals(suppliedCaller.callerScope())
                    || !current.accountId().equals(suppliedCaller.accountId())
                    || denyResult) {

                throw new DeniedException();
            }

            if (resultUnavailable) {
                throw new UnavailableException();
            }

            requireOwnedCase(resultCaseId);

            if (operation == Operation.START_REVIEW
                    && !resultCaseId.toString().equals(targetId)) {

                throw new DeniedException();
            }
        }

        private void requireOwnedCase(UUID candidateCaseId) {
            int matches = count("""
                SELECT count(*) FROM dispute.dispute_case
                WHERE id = ? AND assignment_id = ?
                """, candidateCaseId, assignment);

            if (matches != 1) {
                throw new DeniedException();
            }
        }
    }
}