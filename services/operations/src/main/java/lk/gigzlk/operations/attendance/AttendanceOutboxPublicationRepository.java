package lk.gigzlk.operations.attendance;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
class AttendanceOutboxPublicationRepository {

    private final JdbcTemplate jdbc;

    AttendanceOutboxPublicationRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Optional<Claim> claimNext() {
        return jdbc.query(
                """
                WITH candidate AS (
                    SELECT event.event_id
                    FROM attendance_outbox event
                    WHERE event.published_at IS NULL
                      AND event.next_attempt_at <= statement_timestamp()
                      AND (event.lease_expires_at IS NULL OR event.lease_expires_at <= statement_timestamp())
                      AND (event.action <> 'CHECK_OUT' OR NOT EXISTS (
                          SELECT 1
                          FROM attendance_outbox earlier
                          WHERE earlier.schedule_id = event.schedule_id
                            AND earlier.worker_identity = event.worker_identity
                            AND earlier.action = 'CHECK_IN'
                            AND earlier.published_at IS NULL
                      ))
                    ORDER BY event.next_attempt_at, event.occurred_at, event.event_id
                    LIMIT 1
                    FOR UPDATE OF event SKIP LOCKED
                )
                UPDATE attendance_outbox event
                SET lease_token = gen_random_uuid(),
                    lease_expires_at = statement_timestamp() + INTERVAL '60 seconds'
                FROM candidate
                WHERE event.event_id = candidate.event_id
                RETURNING event.event_id, event.schedule_id, event.worker_identity, event.action,
                          event.schedule_version, event.occurred_at, event.lease_token
                """,
                (row, index) -> new Claim(
                        new AttendanceEventTransport.Event(
                                row.getObject("event_id", UUID.class),
                                row.getObject("schedule_id", UUID.class),
                                row.getString("worker_identity"),
                                AttendanceAction.valueOf(row.getString("action")),
                                row.getLong("schedule_version"),
                                row.getObject("occurred_at", OffsetDateTime.class).toInstant()
                        ),
                        row.getObject("lease_token", UUID.class)
                )
        ).stream().findFirst();
    }

    boolean markPublished(Claim claim) {
        return settle(claim, true);
    }

    boolean scheduleRetry(Claim claim) {
        return settle(claim, false);
    }

    private boolean settle(Claim claim, boolean published) {
        return jdbc.update(
                """
                WITH owned AS (
                    SELECT event_id
                    FROM attendance_outbox
                    WHERE event_id = ? AND lease_token = ?
                    FOR UPDATE SKIP LOCKED
                )
                UPDATE attendance_outbox event
                SET lease_token = NULL,
                    lease_expires_at = NULL,
                    published_at = CASE WHEN ? THEN clock_timestamp() END,
                    next_attempt_at = CASE WHEN ? THEN event.next_attempt_at
                                           ELSE clock_timestamp() + INTERVAL '30 seconds' END
                FROM owned
                WHERE event.event_id = owned.event_id
                  AND event.lease_expires_at > clock_timestamp()
                """,
                claim.event().id(), claim.token(), published, published
        ) == 1;
    }

    record Claim(AttendanceEventTransport.Event event, UUID token) {
    }
}