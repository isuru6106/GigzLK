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
import org.springframework.transaction.support.TransactionSynchronizationManager;

import static org.junit.jupiter.api.Assertions.*;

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
        assertEquals(0, authorization.newMutationChecks);
        assertEquals(0, authorization.resultChecks);
    }

    @Test
    void unavailableContextCreatesNoRecords() {
        authorization.attemptUnavailable = true;

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> open(service, UUID.randomUUID())
        );

        assertRows(0, 0, 0, 0);
    }

    @Test
    void defaultSpringAdapterPreventsMutation() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> open(defaultService, UUID.randomUUID())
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
        assertEquals(1, authorization.newMutationChecks);
        assertEquals(1, authorization.resultChecks);

        authorization.denyAttempt = false;

        assertEquals(original, open(service, key));
        assertEquals(1, authorization.newMutationChecks);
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
        authorization.denyNewMutation = true;

        var anotherInstance = new DisputeCaseApplicationService(
            authorization, mutations
        );

        assertEquals(committed, open(anotherInstance, key));
        assertEquals(1, authorization.newMutationChecks);
        assertEquals(2, authorization.resultChecks);
        assertRows(1, 1, 1, 1);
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
        assertEquals(1, authorization.newMutationChecks);
        assertRows(1, 1, 1, 1);
    }

    @Test
    void deniedReviewAttemptLeavesCaseOpen() {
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
    void reviewDisclosureFailureRecoversWithoutOriginalLifecycleState() {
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
        authorization.denyNewMutation = true;

        assertEquals(committed, review(opened.caseId(), reviewKey));
        assertEquals(2, authorization.newMutationChecks);
        assertRows(1, 2, 2, 2);
    }

    @Test
    void revokedReviewPermissionBlocksReplay() {
        var opened = open(service, UUID.randomUUID());
        UUID reviewKey = UUID.randomUUID();
        var original = review(opened.caseId(), reviewKey);

        authorization.denyAttempt = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> review(opened.caseId(), reviewKey)
        );

        authorization.denyAttempt = false;

        assertEquals(original, review(opened.caseId(), reviewKey));
        assertEquals(2, authorization.newMutationChecks);
        assertRows(1, 2, 2, 2);
    }

    @Test
    void deniedNewOpeningWritesNothingAndSameKeyCanRecover() {
        UUID key = UUID.randomUUID();
        authorization.denyNewMutation = true;

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> open(service, key)
        );

        assertRows(0, 0, 0, 0);
        assertEquals(0, savedKeyCount(key, "OPEN_CASE"));
        assertEquals(0, authorization.resultChecks);

        authorization.denyNewMutation = false;

        open(service, key);

        assertRows(1, 1, 1, 1);
        assertEquals(2, authorization.newMutationChecks);
    }

    @Test
    void unavailableNewMutationContextWritesNothing() {
        UUID key = UUID.randomUUID();
        authorization.newMutationUnavailable = true;

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> open(service, key)
        );

        assertRows(0, 0, 0, 0);
        assertEquals(0, savedKeyCount(key, "OPEN_CASE"));
        assertEquals(0, authorization.resultChecks);
    }

    @Test
    void savedOpeningReplaysButNewKeyRequiresCurrentCreationPermission() {
        UUID originalKey = UUID.randomUUID();
        var original = open(service, originalKey);

        authorization.denyNewMutation = true;

        assertEquals(original, open(service, originalKey));
        assertEquals(1, authorization.newMutationChecks);

        UUID newKey = UUID.randomUUID();

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> open(service, newKey)
        );

        assertEquals(0, savedKeyCount(newKey, "OPEN_CASE"));
        assertRows(1, 1, 1, 1);
    }

    @Test
    void savedReviewReplaysButNewKeyMustPassLifecycleCheck() {
        var opened = open(service, UUID.randomUUID());
        UUID originalKey = UUID.randomUUID();
        var original = review(opened.caseId(), originalKey);

        // The synthetic adapter checks OPEN only for a new review.
        assertEquals("UNDER_REVIEW", status(opened.caseId()));
        assertEquals(original, review(opened.caseId(), originalKey));
        assertEquals(2, authorization.newMutationChecks);

        UUID newKey = UUID.randomUUID();

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> review(opened.caseId(), newKey)
        );

        assertEquals(0, savedKeyCount(newKey, "START_REVIEW"));
        assertRows(1, 2, 2, 2);
    }

    @Test
    void changedSavedRequestConflictsBeforeNewMutationCheck() {
        UUID key = UUID.randomUUID();
        open(service, key);
        authorization.denyNewMutation = true;

        assertThrows(
            DisputeIdempotentMutations.IdempotencyConflictException.class,
            () -> service.openCase(
                proof, key, assignment, "SYNTHETIC_TEST",
                "Changed synthetic description", UUID.randomUUID()
            )
        );

        assertEquals(1, authorization.newMutationChecks);
        assertRows(1, 1, 1, 1);
    }

    @Test
void permissionChangedDuringLockWaitPreventsNewMutation()
        throws Exception {

    UUID key = UUID.randomUUID();
    var executor = java.util.concurrent.Executors.newSingleThreadExecutor();

    // Use the runtime identity, matching the application's lock scope.
    try (Connection blocker = dataSource.getConnection()) {
        requireTestDatabase(blocker);
        blocker.setAutoCommit(false);

        int blockerPid;

        try (var statement = blocker.createStatement();
             var result = statement.executeQuery("SELECT pg_backend_pid()")) {

            assertTrue(result.next());
            blockerPid = result.getInt(1);
        }

        try {
            // Hold exactly the scoped advisory lock that the request needs.
            try (PreparedStatement statement = blocker.prepareStatement("""
                SELECT pg_advisory_xact_lock(
                    hashtextextended(
                        json_build_array(
                            CAST(? AS text),
                            CAST(? AS text),
                            CAST(? AS text)
                        )::text,
                        0
                    )
                )
                """)) {

                statement.setString(1, callerScope);
                statement.setString(2, "OPEN_CASE");
                statement.setString(3, key.toString());

                try (var result = statement.executeQuery()) {
                    assertTrue(result.next());
                }
            }

            var pending = executor.submit(() -> open(service, key));

            // Observe a real database lock wait rather than assuming that
            // a delay means the worker reached the lock.
            long deadline = System.nanoTime()
                + java.util.concurrent.TimeUnit.SECONDS.toNanos(3);

            boolean observedWait = false;

            while (System.nanoTime() < deadline) {
                Boolean waiting = jdbc.queryForObject("""
                    SELECT EXISTS (
                        SELECT 1
                        FROM pg_locks
                        WHERE locktype = 'advisory'
                          AND NOT granted
                          AND ? = ANY(pg_blocking_pids(pid))
                    )
                    """, Boolean.class, blockerPid);

                if (Boolean.TRUE.equals(waiting)) {
                    observedWait = true;
                    break;
                }

                if (pending.isDone()) {
                    fail("Request completed before the expected lock wait");
                }

                Thread.sleep(20);
            }

            assertTrue(
                observedWait,
                "Expected request to wait on the scoped advisory lock"
            );

            // The initial attempt check already passed: the request is
            // blocked inside persistence. Revoke new-mutation permission.
            authorization.denyNewMutation = true;

            // Release the lock so the callback can evaluate current policy.
            blocker.rollback();

            var failure = assertThrows(
                java.util.concurrent.ExecutionException.class,
                () -> pending.get(
                    10, java.util.concurrent.TimeUnit.SECONDS
                )
            );

            assertInstanceOf(
                DisputeAuthorization.DeniedException.class,
                failure.getCause()
            );

            assertEquals(1, authorization.newMutationChecks);
            assertEquals(0, authorization.resultChecks);
            assertEquals(0, savedKeyCount(key, "OPEN_CASE"));
            assertRows(0, 0, 0, 0);
        }
        finally {
            // Always release the blocker before stopping the worker.
            blocker.rollback();
        }
    }
    finally {
        executor.shutdownNow();

        assertTrue(
            executor.awaitTermination(
                10, java.util.concurrent.TimeUnit.SECONDS
            ),
            "Authorization test worker did not terminate"
        );
    }
}

    private DisputeCaseRepository.MutationResult open(
            DisputeCaseApplicationService component, UUID key) {

        return component.openCase(
            proof, key, assignment, "SYNTHETIC_TEST",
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
            SELECT result_case_id, result_case_version,
                   result_status, result_event_id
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
        return jdbc.queryForObject(
            "SELECT status FROM dispute.dispute_case WHERE id = ?",
            String.class, caseId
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
                SELECT id FROM dispute.dispute_case WHERE assignment_id = ?
            )
            """, assignment));

        assertEquals(events, count("""
            SELECT count(*) FROM dispute.dispute_outbox
            WHERE aggregate_id IN (
                SELECT id FROM dispute.dispute_case WHERE assignment_id = ?
            )
            """, assignment));

        assertEquals(savedResults, count("""
            SELECT count(*) FROM dispute.dispute_idempotency
            WHERE result_case_id IN (
                SELECT id FROM dispute.dispute_case WHERE assignment_id = ?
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
     * Synthetic test double only. No real identity, membership or MFA policy.
     * Mutable flags simulate changes between sequential calls.
     */
    private final class TestOnlyAuthorization
            implements DisputeAuthorization {

        private final AuthorizedCaller caller = new AuthorizedCaller(
            callerScope, "synthetic-authorized-account"
        );

        private boolean denyAttempt;
        private boolean attemptUnavailable;
        private volatile boolean denyNewMutation;
        private boolean newMutationUnavailable;
        private boolean denyResult;
        private boolean resultUnavailable;

        private int newMutationChecks;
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
        public void authorizeNewMutation(
                ProofReference suppliedProof,
                Operation operation,
                String targetId,
                AuthorizedCaller suppliedCaller) {

            newMutationChecks++;

            assertTrue(
                TransactionSynchronizationManager.isActualTransactionActive(),
                "New-mutation check must run inside the persistence transaction"
            );

            requireSameCaller(authorizeAttempt(
                suppliedProof, operation, targetId
            ), suppliedCaller);

            if (newMutationUnavailable) {
                throw new UnavailableException();
            }

            if (denyNewMutation) {
                throw new DeniedException();
            }

            if (operation == Operation.START_REVIEW
                    && !"OPEN".equals(status(UUID.fromString(targetId)))) {
                throw new DeniedException();
            }
        }

        @Override
        public void authorizeResult(
                ProofReference suppliedProof,
                Operation operation,
                String targetId,
                AuthorizedCaller suppliedCaller,
                UUID resultCaseId) {

            resultChecks++;

            assertFalse(
                TransactionSynchronizationManager.isActualTransactionActive(),
                "Result disclosure must occur after the persistence transaction"
            );

            requireSameCaller(authorizeAttempt(
                suppliedProof, operation, targetId
            ), suppliedCaller);

            if (denyResult) {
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

        private void requireSameCaller(
                AuthorizedCaller current,
                AuthorizedCaller supplied) {

            if (supplied == null
                    || !current.callerScope().equals(supplied.callerScope())
                    || !current.accountId().equals(supplied.accountId())) {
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