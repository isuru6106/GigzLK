package lk.gigzlk.dispute;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Internal publication bookkeeping only.
 *
 * No scheduler, broker client or live delivery is enabled.
 * Each method owns a short database transaction.
 *
 * Broker calls must occur outside these transactions.
 * A lease fences database completion, not external broker delivery.
 */
@Repository
@Profile("persistence")
public class DisputeOutboxPublicationRepository {

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public DisputeOutboxPublicationRepository(
            JdbcTemplate jdbc,
            PlatformTransactionManager transactionManager) {

        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");

        this.transactions = new TransactionTemplate(
            Objects.requireNonNull(
                transactionManager,
                "transactionManager"
            )
        );

        this.transactions.setIsolationLevel(
            TransactionDefinition.ISOLATION_READ_COMMITTED
        );

        this.transactions.setTimeout(10);
    }

    /**
     * Returns a read-only snapshot of unpublished work at statement start.
     * Due pending events may still be blocked by ordering or outstanding row locks.
     */
    BacklogSnapshot backlogSnapshot() {
        return inTransaction(() -> jdbc.queryForObject(
            """
            SELECT
                count(*) FILTER (WHERE publication.event_id IS NULL) AS untracked,
                count(*) FILTER (
                    WHERE publication.status = 'PENDING'
                        AND publication.next_attempt_at <= statement_timestamp()
                ) AS due_pending,
                count(*) FILTER (
                    WHERE publication.status = 'PENDING'
                        AND publication.next_attempt_at > statement_timestamp()
                ) AS delayed_pending,
                count(*) FILTER (
                    WHERE publication.status = 'IN_FLIGHT'
                        AND publication.lease_expires_at > statement_timestamp()
                ) AS active_leases,
                count(*) FILTER (
                    WHERE publication.status = 'IN_FLIGHT'
                        AND publication.lease_expires_at <= statement_timestamp()
                ) AS expired_leases,
                min(event.occurred_at) AS oldest_unpublished_at
            FROM dispute.dispute_outbox event
            LEFT JOIN dispute.dispute_outbox_publication publication
                ON publication.event_id = event.event_id
            WHERE publication.status IS DISTINCT FROM 'PUBLISHED'
            """,
            (row, index) -> new BacklogSnapshot(
                row.getLong("untracked"),
                row.getLong("due_pending"),
                row.getLong("delayed_pending"),
                row.getLong("active_leases"),
                row.getLong("expired_leases"),
                Optional.ofNullable(row.getObject("oldest_unpublished_at", OffsetDateTime.class))
                    .map(OffsetDateTime::toInstant)
            )
        ));
    }

    record BacklogSnapshot(
            long untracked,
            long duePending,
            long delayedPending,
            long activeLeases,
            long expiredLeases,
            Optional<Instant> oldestUnpublishedAt) {}

    /**
     * Claims at most one eligible event.
     *
     * Earlier unpublished versions block later versions of the same case.
     * Expired claims may be reclaimed with a new token.
     *
     * An empty result does not prove the entire outbox is drained:
     * another worker may hold a lock, or initialization may need another
     * bounded pass.
     */
    public Optional<Claim> claimNext(Duration leaseDuration) {
        long leaseSeconds = wholeSeconds(
            leaseDuration,
            1,
            300,
            "leaseDuration"
        );

        return inTransaction(() -> {
            // Initialize tracking lazily in bounded batches.
            // Missing tracking rows remain unpublished for ordering checks.
            jdbc.update(
                """
                INSERT INTO dispute.dispute_outbox_publication (event_id)
                SELECT event.event_id
                FROM dispute.dispute_outbox event
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM dispute.dispute_outbox_publication publication
                    WHERE publication.event_id = event.event_id
                )
                ORDER BY event.occurred_at, event.event_id
                LIMIT 100
                ON CONFLICT (event_id) DO NOTHING
                """
            );

            UUID token = UUID.randomUUID();

            List<Claim> claims = jdbc.query(
                """
                WITH candidate AS (
                    SELECT publication.event_id
                    FROM dispute.dispute_outbox_publication publication
                    JOIN dispute.dispute_outbox event
                      ON event.event_id = publication.event_id
                    WHERE publication.attempt_count < 9223372036854775807
                      AND (
                          (
                              publication.status = 'PENDING'
                              AND publication.next_attempt_at
                                  <= clock_timestamp()
                          )
                          OR
                          (
                              publication.status = 'IN_FLIGHT'
                              AND publication.lease_expires_at
                                  <= clock_timestamp()
                          )
                      )
                      AND NOT EXISTS (
                          SELECT 1
                          FROM dispute.dispute_outbox earlier
                          LEFT JOIN dispute.dispute_outbox_publication
                              earlier_publication
                            ON earlier_publication.event_id =
                                earlier.event_id
                          WHERE earlier.aggregate_id = event.aggregate_id
                            AND earlier.aggregate_version
                                < event.aggregate_version
                            AND (
                                earlier_publication.event_id IS NULL
                                OR earlier_publication.status
                                    <> 'PUBLISHED'
                            )
                      )
                    ORDER BY event.occurred_at, event.event_id
                    LIMIT 1
                    FOR UPDATE OF publication SKIP LOCKED
                )
                UPDATE dispute.dispute_outbox_publication publication
                SET status = 'IN_FLIGHT',
                    attempt_count = publication.attempt_count + 1,
                    lease_token = ?,
                    lease_expires_at = clock_timestamp()
                        + make_interval(secs => CAST(? AS integer)),
                    published_at = NULL
                FROM candidate, dispute.dispute_outbox event
                WHERE publication.event_id = candidate.event_id
                  AND event.event_id = publication.event_id
                RETURNING event.event_id,
                          event.aggregate_id,
                          event.aggregate_version,
                          event.event_type,
                          event.schema_version,
                          event.correlation_id,
                          event.occurred_at,
                          publication.lease_token,
                          publication.lease_expires_at,
                          publication.attempt_count
                """,
                (row, number) -> new Claim(
                    row.getObject("event_id", UUID.class),
                    row.getObject("aggregate_id", UUID.class),
                    row.getLong("aggregate_version"),
                    row.getString("event_type"),
                    row.getInt("schema_version"),
                    row.getObject("correlation_id", UUID.class),
                    row.getObject(
                        "occurred_at",
                        OffsetDateTime.class
                    ).toInstant(),
                    row.getObject("lease_token", UUID.class),
                    row.getObject(
                        "lease_expires_at",
                        OffsetDateTime.class
                    ).toInstant(),
                    row.getLong("attempt_count")
                ),
                token,
                leaseSeconds
            );

            return claims.stream().findFirst();
        });
    }

    /**
     * Records a confirmed broker acknowledgement for the current lease.
     *
     * False means the event is missing, already completed, or the lease
     * is expired or replaced. It does not authorize another broker send.
     */
    public boolean markPublished(UUID eventId, UUID leaseToken) {
        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(leaseToken, "leaseToken");

        return inTransaction(() -> {
            lockPublication(eventId);

            return jdbc.update(
                """
                UPDATE dispute.dispute_outbox_publication
                SET status = 'PUBLISHED',
                    lease_token = NULL,
                    lease_expires_at = NULL,
                    published_at = clock_timestamp()
                WHERE event_id = ?
                  AND status = 'IN_FLIGHT'
                  AND lease_token = ?
                  AND lease_expires_at > clock_timestamp()
                """,
                eventId,
                leaseToken
            ) == 1;
        });
    }

    /**
     * Schedules a retry for the current unexpired lease.
     *
     * The caller selects a bounded delay. Retry classification, backoff,
     * jitter, quarantine and operational policy belong to the worker.
     * No raw exception text or sensitive payload is stored here.
     */
    public boolean scheduleRetry(
            UUID eventId,
            UUID leaseToken,
            Duration delay) {

        Objects.requireNonNull(eventId, "eventId");
        Objects.requireNonNull(leaseToken, "leaseToken");

        long delaySeconds = wholeSeconds(
            delay,
            0,
            3600,
            "delay"
        );

        return inTransaction(() -> {
            lockPublication(eventId);

            return jdbc.update(
                """
                UPDATE dispute.dispute_outbox_publication
                SET status = 'PENDING',
                    next_attempt_at = clock_timestamp()
                        + make_interval(secs => CAST(? AS integer)),
                    lease_token = NULL,
                    lease_expires_at = NULL,
                    published_at = NULL
                WHERE event_id = ?
                  AND status = 'IN_FLIGHT'
                  AND lease_token = ?
                  AND lease_expires_at > clock_timestamp()
                """,
                delaySeconds,
                eventId,
                leaseToken
            ) == 1;
        });
    }

    private void lockPublication(UUID eventId) {
        // Evaluate lease expiry in the subsequent statement, after any
        // wait for this row lock has completed.
        jdbc.query(
            """
            SELECT event_id
            FROM dispute.dispute_outbox_publication
            WHERE event_id = ?
            FOR NO KEY UPDATE
            """,
            (row, number) -> row.getObject("event_id", UUID.class),
            eventId
        );
    }

    private <T> T inTransaction(Supplier<T> operation) {
        if (TransactionSynchronizationManager
                .isActualTransactionActive()) {

            throw new IllegalStateException(
                "Publication bookkeeping requires its own transaction"
            );
        }

        return Objects.requireNonNull(
            transactions.execute(transaction -> {
                jdbc.execute("SET LOCAL lock_timeout = '5s'");
                return operation.get();
            })
        );
    }

    private static long wholeSeconds(
            Duration duration,
            long minimum,
            long maximum,
            String field) {

        Objects.requireNonNull(duration, field);

        if (duration.getNano() != 0
                || duration.getSeconds() < minimum
                || duration.getSeconds() > maximum) {

            throw new IllegalArgumentException(
                field + " must be whole seconds between "
                    + minimum + " and " + maximum
            );
        }

        return duration.getSeconds();
    }

    /**
     * Immutable event facts plus the current publication claim.
     *
     * This is an internal representation, not an approved wire envelope.
     */
    public record Claim(
            UUID eventId,
            UUID aggregateId,
            long aggregateVersion,
            String eventType,
            int schemaVersion,
            UUID correlationId,
            Instant occurredAt,
            UUID leaseToken,
            Instant leaseExpiresAt,
            long attemptCount) {

        @Override
        public String toString() {
            return "OutboxClaim[redacted]";
        }
    }
}