package lk.gigzlk.dispute;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;

import io.micrometer.core.instrument.MeterRegistry;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT
)
@ActiveProfiles("persistence")
class DisputeOutboxPublicationIT {

    private static final Duration LEASE = Duration.ofSeconds(60);

    private final String assignmentId =
        "synthetic-publication-" + UUID.randomUUID();

    @Autowired
    private DataSource dataSource;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private DisputeCaseRepository cases;

    @Autowired
    private DisputeOutboxPublicationRepository publications;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private DisputeOutboxWorker defaultWorker;

    @Autowired
    private MeterRegistry meters;

    @BeforeEach
    void requireEmptyIsolatedOutbox() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            assertIsolatedDatabase(connection);
        }

        assertEquals(
            Long.valueOf(0L),
            jdbc.queryForObject(
                "SELECT count(*) FROM dispute.dispute_outbox",
                Long.class
            ),
            "Run publication tests with no other outbox fixtures or workers"
        );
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

                // Publication tracking is removed by its cascading FK.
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
    void emptyOutboxProducesNoClaim() {
        assertTrue(publications.claimNext(LEASE).isEmpty());
    }

    @Test
    void claimPreservesOriginalEventFactsAndCompletionIsFinal() {
        UUID correlationId = UUID.randomUUID();

        DisputeCaseRepository.MutationResult opened = cases.openCase(
            assignmentId,
            "synthetic-opener",
            "SYNTHETIC_TEST",
            "Synthetic publication fixture.",
            correlationId
        );

        OffsetDateTime occurredAt = jdbc.queryForObject(
            """
            SELECT occurred_at
            FROM dispute.dispute_outbox
            WHERE event_id = ?
            """,
            (row, number) ->
                row.getObject("occurred_at", OffsetDateTime.class),
            opened.eventId()
        );

        assertNotNull(occurredAt);

        DisputeOutboxPublicationRepository.Claim claim = claim();

        assertAll(
            () -> assertEquals(opened.eventId(), claim.eventId()),
            () -> assertEquals(opened.caseId(), claim.aggregateId()),
            () -> assertEquals(1L, claim.aggregateVersion()),
            () -> assertEquals("DISPUTE_OPENED", claim.eventType()),
            () -> assertEquals(1, claim.schemaVersion()),
            () -> assertEquals(correlationId, claim.correlationId()),
            () -> assertEquals(
                occurredAt.toInstant(),
                claim.occurredAt()
            ),
            () -> assertEquals(1L, claim.attemptCount()),
            () -> assertNotNull(claim.leaseToken()),
            () -> assertEquals(
                "OutboxClaim[redacted]",
                claim.toString()
            )
        );

        assertTrue(publications.markPublished(
            claim.eventId(),
            claim.leaseToken()
        ));

        assertFalse(publications.markPublished(
            claim.eventId(),
            claim.leaseToken()
        ));

        assertFalse(publications.scheduleRetry(
            claim.eventId(),
            claim.leaseToken(),
            Duration.ZERO
        ));

        assertTrue(publications.claimNext(LEASE).isEmpty());
        assertDomainUnchanged(opened.caseId(), 1L);
    }

    @Test
    void earlierUnpublishedVersionBlocksLaterCaseVersion() {
        DisputeCaseRepository.MutationResult opened = openFixture();

        DisputeCaseRepository.MutationResult reviewed =
            cases.startReview(
                opened.caseId(),
                1L,
                "synthetic-reviewer",
                UUID.randomUUID()
            );

        DisputeOutboxPublicationRepository.Claim first = claim();

        assertEquals(opened.eventId(), first.eventId());
        assertEquals(1L, first.aggregateVersion());
        assertBacklog(0, 1, 0, 1, 0, Optional.of(first.occurredAt()));

        assertTrue(
            publications.claimNext(LEASE).isEmpty(),
            "Version two must remain blocked while version one is in flight"
        );

        assertTrue(publications.markPublished(
            first.eventId(),
            first.leaseToken()
        ));

        DisputeOutboxPublicationRepository.Claim second = claim();

        assertEquals(reviewed.eventId(), second.eventId());
        assertEquals(2L, second.aggregateVersion());
        assertEquals("DISPUTE_REVIEW_STARTED", second.eventType());
        assertBacklog(0, 0, 0, 1, 0, Optional.of(second.occurredAt()));

        assertDomainUnchanged(opened.caseId(), 2L);
    }

    @Test
    void retryPreservesFactsAndReplacesLeaseToken() {
        openFixture();

        DisputeOutboxPublicationRepository.Claim first = claim();

        assertTrue(publications.scheduleRetry(
            first.eventId(),
            first.leaseToken(),
            Duration.ZERO
        ));

        DisputeOutboxPublicationRepository.Claim second = claim();

        assertSameEventFacts(first, second);
        assertNotEquals(first.leaseToken(), second.leaseToken());
        assertEquals(2L, second.attemptCount());

        assertFalse(publications.markPublished(
            first.eventId(),
            first.leaseToken()
        ));

        assertFalse(publications.scheduleRetry(
            first.eventId(),
            first.leaseToken(),
            Duration.ZERO
        ));

        assertTrue(publications.markPublished(
            second.eventId(),
            second.leaseToken()
        ));
    }

    @Test
    void delayedRetryIsNotImmediatelyEligible() {
        openFixture();

        DisputeOutboxPublicationRepository.Claim first = claim();

        assertTrue(publications.scheduleRetry(
            first.eventId(),
            first.leaseToken(),
            Duration.ofSeconds(300)
        ));

        assertTrue(publications.claimNext(LEASE).isEmpty());

        // Test-only clock positioning; avoid waiting five minutes.
        jdbc.update(
            """
            UPDATE dispute.dispute_outbox_publication
            SET next_attempt_at = clock_timestamp() - interval '1 second'
            WHERE event_id = ?
            """,
            first.eventId()
        );

        DisputeOutboxPublicationRepository.Claim second = claim();

        assertSameEventFacts(first, second);
        assertEquals(2L, second.attemptCount());
    }

    @Test
    void expiredLeaseCannotCompleteAndCanBeReclaimed() {
        openFixture();

        DisputeOutboxPublicationRepository.Claim first = claim();

        // Test-only expiry; no production clock override is introduced.
        jdbc.update(
            """
            UPDATE dispute.dispute_outbox_publication
            SET lease_expires_at =
                clock_timestamp() - interval '1 second'
            WHERE event_id = ?
            """,
            first.eventId()
        );

        assertFalse(publications.markPublished(
            first.eventId(),
            first.leaseToken()
        ));

        assertFalse(publications.scheduleRetry(
            first.eventId(),
            first.leaseToken(),
            Duration.ZERO
        ));

        DisputeOutboxPublicationRepository.Claim second = claim();

        assertSameEventFacts(first, second);
        assertNotEquals(first.leaseToken(), second.leaseToken());
        assertEquals(2L, second.attemptCount());

        assertFalse(publications.markPublished(
            first.eventId(),
            first.leaseToken()
        ));

        assertTrue(publications.markPublished(
            second.eventId(),
            second.leaseToken()
        ));
    }

    @Test
    void concurrentWorkersDoNotBothClaimTheSameUnexpiredEvent()
            throws Exception {

        DisputeCaseRepository.MutationResult opened = openFixture();

        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);

        try {
            Future<Optional<DisputeOutboxPublicationRepository.Claim>>
                first = executor.submit(() -> {
                    assertTrue(start.await(5, TimeUnit.SECONDS));
                    return publications.claimNext(LEASE);
                });

            Future<Optional<DisputeOutboxPublicationRepository.Claim>>
                second = executor.submit(() -> {
                    assertTrue(start.await(5, TimeUnit.SECONDS));
                    return publications.claimNext(LEASE);
                });

            start.countDown();

            Optional<DisputeOutboxPublicationRepository.Claim> a =
                first.get(15, TimeUnit.SECONDS);

            Optional<DisputeOutboxPublicationRepository.Claim> b =
                second.get(15, TimeUnit.SECONDS);

            assertNotEquals(a.isPresent(), b.isPresent());

            DisputeOutboxPublicationRepository.Claim winner =
                a.isPresent() ? a.orElseThrow() : b.orElseThrow();

            assertEquals(opened.eventId(), winner.eventId());
            assertEquals(1L, winner.attemptCount());

            assertEquals(
                Long.valueOf(1L),
                jdbc.queryForObject(
                    """
                    SELECT count(*)
                    FROM dispute.dispute_outbox_publication
                    WHERE event_id = ?
                      AND status = 'IN_FLIGHT'
                      AND attempt_count = 1
                    """,
                    Long.class,
                    opened.eventId()
                )
            );
        }
        finally {
            start.countDown();
            executor.shutdown();

            if (!executor.awaitTermination(15, TimeUnit.SECONDS)) {
                executor.shutdownNow();

                assertTrue(
                    executor.awaitTermination(10, TimeUnit.SECONDS),
                    "Workers must terminate before fixture cleanup"
                );
            }
        }
    }

    @Test
    void rejectsAmbientTransactions() {
        TransactionTemplate transaction =
            new TransactionTemplate(transactionManager);

        transaction.executeWithoutResult(status -> {
            assertThrows(
                IllegalStateException.class,
                () -> publications.claimNext(LEASE)
            );

            assertThrows(
                IllegalStateException.class,
                () -> publications.markPublished(
                    UUID.randomUUID(),
                    UUID.randomUUID()
                )
            );

            assertThrows(
                IllegalStateException.class,
                () -> publications.scheduleRetry(
                    UUID.randomUUID(),
                    UUID.randomUUID(),
                    Duration.ZERO
                )
            );
        });
    }

    @Test
    void defaultWorkerReportsUnavailableAndSchedulesRetry() {
        openFixture();
        var counter = meters.counter("dispute.outbox.polls",
            "delivery", "unavailable", "bookkeeping", "retry_scheduled");
        double previousCount = counter.count();

        assertEquals(new DisputeOutboxWorker.Result(
            DisputeOutboxWorker.Delivery.UNAVAILABLE, DisputeOutboxWorker.Bookkeeping.RETRY_SCHEDULED
        ), defaultWorker.processNext());
        assertEquals(previousCount + 1.0, counter.count());
        assertTrue(publications.claimNext(LEASE).isEmpty());
    }

    @Test
    void workerSendsOutsideTransactionAndPreservesEventAcrossRetry() {
        UUID caseId = openFixture().caseId();
        var sent = new ArrayList<DisputeOutboxTransport.Event>();
        var worker = new DisputeOutboxWorker(publications, event -> {
            assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            assertFalse(TransactionSynchronizationManager.hasResource(dataSource));
            sent.add(event);
            return sent.size() == 1
                ? DisputeOutboxTransport.DeliveryOutcome.NOT_ACKNOWLEDGED
                : DisputeOutboxTransport.DeliveryOutcome.ACKNOWLEDGED;
        }, meters);

        assertEquals(new DisputeOutboxWorker.Result(
            DisputeOutboxWorker.Delivery.NOT_ACKNOWLEDGED, DisputeOutboxWorker.Bookkeeping.RETRY_SCHEDULED
        ), worker.processNext());
        assertEquals(1, sent.size());
        assertEquals(caseId, sent.getFirst().aggregateId());
        assertEquals(DisputeOutboxWorker.Bookkeeping.NO_ELIGIBLE_EVENT, worker.processNext().bookkeeping());
        jdbc.update("""
            UPDATE dispute.dispute_outbox_publication
            SET next_attempt_at = clock_timestamp() - interval '1 second'
            WHERE event_id = ?
            """, sent.getFirst().eventId());

        assertEquals(new DisputeOutboxWorker.Result(
            DisputeOutboxWorker.Delivery.ACKNOWLEDGED, DisputeOutboxWorker.Bookkeeping.PUBLISHED
        ), worker.processNext());
        assertEquals(2, sent.size());
        assertEquals(sent.getFirst(), sent.getLast());
        assertEquals(DisputeOutboxWorker.Bookkeeping.NO_ELIGIBLE_EVENT, worker.processNext().bookkeeping());
        assertDomainUnchanged(caseId, 1);
    }

    @Test
    void expiredWorkerReportsAcknowledgementWithoutRecordingPublication() {
        openFixture();
        var worker = new DisputeOutboxWorker(publications, event -> {
            assertEquals(1, jdbc.update("""
                UPDATE dispute.dispute_outbox_publication
                SET lease_expires_at = clock_timestamp() - interval '1 second'
                WHERE event_id = ?
                """, event.eventId()));
            return DisputeOutboxTransport.DeliveryOutcome.ACKNOWLEDGED;
        }, meters);

        assertEquals(new DisputeOutboxWorker.Result(
            DisputeOutboxWorker.Delivery.ACKNOWLEDGED, DisputeOutboxWorker.Bookkeeping.LEASE_LOST
        ), worker.processNext());
        assertEquals(2L, claim().attemptCount());
    }

    @Test
    void backlogSnapshotTracksUnpublishedStatesWithoutCreatingTrackingRows() {
        assertBacklog(0, 0, 0, 0, 0, Optional.empty());
        var opened = openFixture();
        var occurredAt = Optional.ofNullable(jdbc.queryForObject("""
            SELECT occurred_at FROM dispute.dispute_outbox WHERE event_id = ?
            """, OffsetDateTime.class, opened.eventId())).map(OffsetDateTime::toInstant);

        assertTrue(occurredAt.isPresent());
        assertBacklog(1, 0, 0, 0, 0, occurredAt);
        assertBacklog(1, 0, 0, 0, 0, occurredAt);
        assertEquals(0L, jdbc.queryForObject("""
            SELECT count(*) FROM dispute.dispute_outbox_publication WHERE event_id = ?
            """, Long.class, opened.eventId()).longValue());

        var claimed = claim();
        assertBacklog(0, 0, 0, 1, 0, occurredAt);
        jdbc.update("""
            UPDATE dispute.dispute_outbox_publication
            SET lease_expires_at = statement_timestamp() - interval '1 second'
            WHERE event_id = ?
            """, claimed.eventId());
        assertBacklog(0, 0, 0, 0, 1, occurredAt);

        var reclaimed = claim();
        assertTrue(publications.scheduleRetry(
            reclaimed.eventId(), reclaimed.leaseToken(), Duration.ofSeconds(300)
        ));
        assertBacklog(0, 0, 1, 0, 0, occurredAt);
        jdbc.update("""
            UPDATE dispute.dispute_outbox_publication
            SET next_attempt_at = statement_timestamp() - interval '1 second'
            WHERE event_id = ?
            """, claimed.eventId());
        assertBacklog(0, 1, 0, 0, 0, occurredAt);

        var ready = claim();
        assertTrue(publications.markPublished(ready.eventId(), ready.leaseToken()));
        assertBacklog(0, 0, 0, 0, 0, Optional.empty());
    }

    @Test
    void backlogReadsCommittedLeaseWhileConcurrentUpdateHoldsRowLock() throws Exception {
        openFixture();
        var claimed = claim();
        var oldest = Optional.of(claimed.occurredAt());
        var active = new DisputeOutboxPublicationRepository.BacklogSnapshot(0, 0, 0, 1, 0, oldest);

        try (var reader = Executors.newSingleThreadExecutor();
             var writer = dataSource.getConnection()) {
            writer.setAutoCommit(false);
            try (var update = writer.prepareStatement("""
                UPDATE dispute.dispute_outbox_publication
                SET lease_expires_at = statement_timestamp() - interval '1 second'
                WHERE event_id = ?
                """)) {
                update.setObject(1, claimed.eventId());
                assertEquals(1, update.executeUpdate());

                var pendingRead = reader.submit(publications::backlogSnapshot);
                assertEquals(active, pendingRead.get(8, TimeUnit.SECONDS));
                writer.commit();
            } finally {
                // Release the row lock before waiting for the reader on a failed assertion.
                writer.rollback();
            }
        }

        assertBacklog(0, 0, 0, 0, 1, oldest);
    }

    @ParameterizedTest
    @ValueSource(ints = {1_000, 10_000})
    void measuresBacklogAtSyntheticScale(int eventsPerState) {
        seedBacklog(eventsPerState);
        var oldest = Optional.ofNullable(jdbc.queryForObject("""
            SELECT min(occurred_at) FROM dispute.dispute_outbox
            """, OffsetDateTime.class)).map(OffsetDateTime::toInstant);
        assertTrue(oldest.isPresent());

        var expected = new DisputeOutboxPublicationRepository.BacklogSnapshot(
            eventsPerState, eventsPerState, eventsPerState, eventsPerState, eventsPerState, oldest
        );
        assertEquals(expected, publications.backlogSnapshot()); // Warm up the query path.

        long[] elapsedNanos = new long[7];
        for (int index = 0; index < elapsedNanos.length; index++) {
            long start = System.nanoTime();
            var snapshot = publications.backlogSnapshot();
            elapsedNanos[index] = System.nanoTime() - start;
            assertEquals(expected, snapshot);
        }
        Arrays.sort(elapsedNanos);
        System.out.printf(Locale.ROOT,
            "Outbox backlog scale: events=%d samples=%d min_ms=%.3f median_ms=%.3f max_ms=%.3f%n",
            eventsPerState * 6, elapsedNanos.length, elapsedNanos[0] / 1_000_000.0,
            elapsedNanos[elapsedNanos.length / 2] / 1_000_000.0,
            elapsedNanos[elapsedNanos.length - 1] / 1_000_000.0);
    }

    private void seedBacklog(int eventsPerState) {
        new TransactionTemplate(transactionManager).executeWithoutResult(transaction -> {
            jdbc.update("""
                INSERT INTO dispute.dispute_case (
                    id, assignment_id, opened_by_account_id, reason_code,
                    description, status, version, created_at, updated_at
                )
                SELECT gen_random_uuid(), ?, 'synthetic-opener', 'SYNTHETIC_TEST',
                       'Synthetic backlog fixture', 'OPEN', 1,
                       transaction_timestamp(), transaction_timestamp()
                FROM generate_series(1, ?)
                """, assignmentId, eventsPerState * 6);
            jdbc.update("""
                INSERT INTO dispute.dispute_history (
                    id, dispute_id, case_version, action, actor_account_id,
                    correlation_id, event_id, created_at
                )
                SELECT gen_random_uuid(), id, 1, 'OPEN_CASE', 'synthetic-opener',
                       id, id, created_at
                FROM dispute.dispute_case
                WHERE assignment_id = ?
                """, assignmentId);
            jdbc.update("""
                INSERT INTO dispute.dispute_outbox (
                    event_id, aggregate_id, aggregate_version, event_type,
                    schema_version, correlation_id, occurred_at
                )
                SELECT id, id, 1, 'DISPUTE_OPENED', 1, id, created_at
                FROM dispute.dispute_case
                WHERE assignment_id = ?
                """, assignmentId);
            jdbc.update("""
                WITH numbered AS (
                    SELECT id, (row_number() OVER (ORDER BY id) - 1) % 6 AS bucket
                    FROM dispute.dispute_case
                    WHERE assignment_id = ?
                )
                INSERT INTO dispute.dispute_outbox_publication (
                    event_id, status, attempt_count, next_attempt_at,
                    lease_token, lease_expires_at, published_at
                )
                SELECT id,
                       CASE WHEN bucket IN (1, 2) THEN 'PENDING'
                            WHEN bucket IN (3, 4) THEN 'IN_FLIGHT'
                            ELSE 'PUBLISHED' END,
                       1,
                       CASE WHEN bucket = 1 THEN transaction_timestamp() - interval '1 hour'
                            WHEN bucket = 2 THEN transaction_timestamp() + interval '1 hour'
                            ELSE transaction_timestamp() END,
                       CASE WHEN bucket IN (3, 4) THEN gen_random_uuid() END,
                       CASE WHEN bucket = 3 THEN transaction_timestamp() + interval '1 hour'
                            WHEN bucket = 4 THEN transaction_timestamp() - interval '1 hour' END,
                       CASE WHEN bucket = 5 THEN transaction_timestamp() END
                FROM numbered
                WHERE bucket != 0
                """, assignmentId);
        });
    }

    private void assertBacklog(long untracked, long due, long delayed, long active,
            long expired, Optional<Instant> oldest) {
        assertEquals(new DisputeOutboxPublicationRepository.BacklogSnapshot(
            untracked, due, delayed, active, expired, oldest
        ), publications.backlogSnapshot());
    }

    private DisputeCaseRepository.MutationResult openFixture() {
        return cases.openCase(
            assignmentId,
            "synthetic-opener",
            "SYNTHETIC_TEST",
            "Synthetic publication fixture.",
            UUID.randomUUID()
        );
    }

    private DisputeOutboxPublicationRepository.Claim claim() {
        return publications.claimNext(LEASE).orElseThrow();
    }

    private static void assertSameEventFacts(
            DisputeOutboxPublicationRepository.Claim first,
            DisputeOutboxPublicationRepository.Claim second) {

        assertAll(
            () -> assertEquals(first.eventId(), second.eventId()),
            () -> assertEquals(
                first.aggregateId(),
                second.aggregateId()
            ),
            () -> assertEquals(
                first.aggregateVersion(),
                second.aggregateVersion()
            ),
            () -> assertEquals(first.eventType(), second.eventType()),
            () -> assertEquals(
                first.schemaVersion(),
                second.schemaVersion()
            ),
            () -> assertEquals(
                first.correlationId(),
                second.correlationId()
            ),
            () -> assertEquals(
                first.occurredAt(),
                second.occurredAt()
            )
        );
    }

    private void assertDomainUnchanged(UUID caseId, long version) {
        assertEquals(
            Long.valueOf(version),
            jdbc.queryForObject(
                "SELECT version FROM dispute.dispute_case WHERE id = ?",
                Long.class,
                caseId
            )
        );

        assertEquals(
            Long.valueOf(version),
            jdbc.queryForObject(
                """
                SELECT count(*) FROM dispute.dispute_history
                WHERE dispute_id = ?
                """,
                Long.class,
                caseId
            )
        );

        assertEquals(
            Long.valueOf(version),
            jdbc.queryForObject(
                """
                SELECT count(*) FROM dispute.dispute_outbox
                WHERE aggregate_id = ?
                """,
                Long.class,
                caseId
            )
        );

        assertEquals(
            Long.valueOf(0L),
            jdbc.queryForObject(
                """
                SELECT count(*) FROM dispute.dispute_idempotency
                WHERE result_case_id = ?
                """,
                Long.class,
                caseId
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