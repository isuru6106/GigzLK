package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import lk.gigzlk.dispute.DisputeAuthorization.AuthorizedCaller;
import lk.gigzlk.dispute.DisputeAuthorization.DeniedException;
import lk.gigzlk.dispute.DisputeAuthorization.ProofReference;
import lk.gigzlk.dispute.DisputeAuthorization.UnavailableException;

import static lk.gigzlk.dispute.DisputeAuthorization.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.same;
import static org.mockito.Mockito.*;

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT
)
@ActiveProfiles("persistence")
class DisputeCaseReadIT {

    private final String assignmentId =
        "synthetic-case-read-" + UUID.randomUUID();

    private final ProofReference proof =
        new ProofReference(UUID.randomUUID());

    private final AuthorizedCaller caller =
        new AuthorizedCaller(
            "synthetic-case-read-scope",
            "synthetic-case-read-account"
        );

    @Autowired
    private DataSource dataSource;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DisputeCaseRepository mutations;

    @Autowired
    private DisputeCaseSummaryRepository summaries;

    @Autowired
    private DisputeCaseReadService defaultReadService;

    @BeforeEach
    void requireIsolatedDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            assertIsolatedDatabase(connection);
        }
    }

    @AfterEach
    void removeOnlyThisTestsFixtures() throws SQLException {
        String url = requiredEnvironment("DISPUTE_DB_URL");
        String username =
            requiredEnvironment("DISPUTE_MIGRATION_USERNAME");
        String password =
            requiredEnvironment("DISPUTE_MIGRATION_PASSWORD");

        try (Connection connection = DriverManager.getConnection(
                url, username, password)) {

            assertIsolatedDatabase(connection);
            connection.setAutoCommit(false);

            try {
                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_idempotency
                    WHERE result_case_id IN (
                        SELECT id
                        FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """
                );

                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_outbox
                    WHERE aggregate_id IN (
                        SELECT id
                        FROM dispute.dispute_case
                        WHERE assignment_id = ?
                    )
                    """
                );

                deleteFixtures(
                    connection,
                    """
                    DELETE FROM dispute.dispute_history
                    WHERE dispute_id IN (
                        SELECT id
                        FROM dispute.dispute_case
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
    void repositoryReturnsCommittedOpenCaseProjection() {
        DisputeCaseRepository.MutationResult opened = openFixture();

        DisputeCaseSummary summary = summaries.findById(
            opened.caseId()
        ).orElseThrow();

        OffsetDateTime createdAt = jdbc.queryForObject(
            """
            SELECT created_at
            FROM dispute.dispute_case
            WHERE id = ?
            """,
            (row, number) ->
                row.getObject("created_at", OffsetDateTime.class),
            opened.caseId()
        );

        assertNotNull(createdAt);

        assertAll(
            () -> assertEquals(opened.caseId(), summary.caseId()),
            () -> assertEquals(assignmentId, summary.assignmentId()),
            () -> assertEquals("OPEN", summary.status()),
            () -> assertEquals(1L, summary.version()),
            () -> assertEquals(
                createdAt.toInstant(),
                summary.createdAt()
            ),
            () -> assertEquals(
                summary.createdAt(),
                summary.updatedAt()
            ),
            () -> assertEquals(
                DisputeCaseSummary.FinancialCapability.UNAVAILABLE,
                summary.financialCapability()
            )
        );
    }

    @Test
    void repositoryReturnsCurrentCommittedReviewState() {
        DisputeCaseRepository.MutationResult opened = openFixture();

        DisputeCaseSummary before = summaries.findById(
            opened.caseId()
        ).orElseThrow();

        mutations.startReview(
            opened.caseId(),
            1L,
            "synthetic-reviewer",
            UUID.randomUUID()
        );

        DisputeCaseSummary after = summaries.findById(
            opened.caseId()
        ).orElseThrow();

        OffsetDateTime updatedAt = jdbc.queryForObject(
            """
            SELECT updated_at
            FROM dispute.dispute_case
            WHERE id = ?
            """,
            (row, number) ->
                row.getObject("updated_at", OffsetDateTime.class),
            opened.caseId()
        );

        assertNotNull(updatedAt);

        assertAll(
            () -> assertEquals("UNDER_REVIEW", after.status()),
            () -> assertEquals(2L, after.version()),
            () -> assertEquals(
                before.createdAt(),
                after.createdAt()
            ),
            () -> assertEquals(
                updatedAt.toInstant(),
                after.updatedAt()
            ),
            () -> assertFalse(
                after.updatedAt().isBefore(after.createdAt())
            )
        );
    }

    @Test
    void repositoryReturnsEmptyForMissingCase() {
        UUID missingCaseId = UUID.randomUUID();

        assertEquals(
            Optional.empty(),
            summaries.findById(missingCaseId)
        );
    }

    @Test
    void defaultApplicationBoundaryDeniesPresentAndMissingCases() {
        DisputeCaseRepository.MutationResult opened = openFixture();
        List<Long> before = fixtureCounts();

        assertThrows(
            UnavailableException.class,
            () -> defaultReadService.findSummary(
                proof,
                opened.caseId()
            )
        );

        assertThrows(
            UnavailableException.class,
            () -> defaultReadService.findSummary(
                proof,
                UUID.randomUUID()
            )
        );

        assertEquals(before, fixtureCounts());
    }

    @Test
    void syntheticAuthorizationAllowsExactSnapshotWithoutWrites() {
        DisputeCaseRepository.MutationResult opened = openFixture();

        DisputeCaseReadAuthorization authorization =
            mock(DisputeCaseReadAuthorization.class);

        when(authorization.authorizeLookup(
            proof,
            opened.caseId()
        )).thenReturn(caller);

        DisputeCaseReadService service = new DisputeCaseReadService(
            authorization,
            summaries
        );

        List<Long> before = fixtureCounts();

        Optional<DisputeCaseSummary> outcome = service.findSummary(
            proof,
            opened.caseId()
        );

        DisputeCaseSummary summary = outcome.orElseThrow();

        assertEquals(opened.caseId(), summary.caseId());
        assertEquals(assignmentId, summary.assignmentId());

        verify(authorization).authorizeLookup(
            proof,
            opened.caseId()
        );

        verify(authorization).authorizeOutcome(
            eq(proof),
            eq(opened.caseId()),
            same(caller),
            same(outcome)
        );

        verifyNoMoreInteractions(authorization);

        assertEquals(before, fixtureCounts());
    }

    @Test
    void syntheticOutcomeDenialPreventsReturningExistingSummary() {
        DisputeCaseRepository.MutationResult opened = openFixture();

        DisputeCaseReadAuthorization authorization =
            mock(DisputeCaseReadAuthorization.class);

        when(authorization.authorizeLookup(
            proof,
            opened.caseId()
        )).thenReturn(caller);

        doAnswer(invocation -> {
            Optional<DisputeCaseSummary> outcome =
                invocation.getArgument(3);

            DisputeCaseSummary summary = outcome.orElseThrow();

            assertEquals(opened.caseId(), summary.caseId());
            assertEquals(assignmentId, summary.assignmentId());

            throw new DeniedException();
        }).when(authorization).authorizeOutcome(
            eq(proof),
            eq(opened.caseId()),
            same(caller),
            any()
        );

        DisputeCaseReadService service = new DisputeCaseReadService(
            authorization,
            summaries
        );

        List<Long> before = fixtureCounts();

        assertThrows(
            DeniedException.class,
            () -> service.findSummary(proof, opened.caseId())
        );

        assertEquals(before, fixtureCounts());
    }

    @Test
    void missingOutcomeStillRequiresDisclosureAuthorization() {
        UUID missingCaseId = UUID.randomUUID();

        DisputeCaseReadAuthorization authorization =
            mock(DisputeCaseReadAuthorization.class);

        when(authorization.authorizeLookup(
            proof,
            missingCaseId
        )).thenReturn(caller);

        doAnswer(invocation -> {
            Optional<DisputeCaseSummary> outcome =
                invocation.getArgument(3);

            assertTrue(outcome.isEmpty());

            throw new DeniedException();
        }).when(authorization).authorizeOutcome(
            eq(proof),
            eq(missingCaseId),
            same(caller),
            any()
        );

        DisputeCaseReadService service = new DisputeCaseReadService(
            authorization,
            summaries
        );

        assertThrows(
            DeniedException.class,
            () -> service.findSummary(proof, missingCaseId)
        );

        assertEquals(List.of(0L, 0L, 0L, 0L), fixtureCounts());
    }

    private DisputeCaseRepository.MutationResult openFixture() {
        return mutations.openCase(
            assignmentId,
            "synthetic-case-read-account",
            "SYNTHETIC_TEST",
            "Synthetic private description excluded from the summary.",
            UUID.randomUUID()
        );
    }

    private List<Long> fixtureCounts() {
        Long cases = jdbc.queryForObject(
            """
            SELECT count(*)
            FROM dispute.dispute_case
            WHERE assignment_id = ?
            """,
            Long.class,
            assignmentId
        );

        Long history = jdbc.queryForObject(
            """
            SELECT count(*)
            FROM dispute.dispute_history
            WHERE dispute_id IN (
                SELECT id
                FROM dispute.dispute_case
                WHERE assignment_id = ?
            )
            """,
            Long.class,
            assignmentId
        );

        Long outbox = jdbc.queryForObject(
            """
            SELECT count(*)
            FROM dispute.dispute_outbox
            WHERE aggregate_id IN (
                SELECT id
                FROM dispute.dispute_case
                WHERE assignment_id = ?
            )
            """,
            Long.class,
            assignmentId
        );

        Long idempotency = jdbc.queryForObject(
            """
            SELECT count(*)
            FROM dispute.dispute_idempotency
            WHERE result_case_id IN (
                SELECT id
                FROM dispute.dispute_case
                WHERE assignment_id = ?
            )
            """,
            Long.class,
            assignmentId
        );

        return List.of(cases, history, outbox, idempotency);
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