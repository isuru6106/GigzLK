package lk.gigzlk.operations.scheduling;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
class ScheduleReminderService {

    private static final Duration MAX_LEAD_TIME = Duration.ofDays(7);
    private static final int MAX_RESULTS = 100;
    private static final int MATERIALIZATION_BATCH_SIZE = 100;

    private final JdbcTemplate jdbc;
    private final int leadSeconds;

    ScheduleReminderService(
            JdbcTemplate jdbc,
            @Value("${operations.reminders.lead-time:PT30M}") String configuredLeadTime
    ) {
        this.jdbc = jdbc;
        Duration leadTime = Duration.parse(configuredLeadTime);
        if (leadTime.isZero() || leadTime.isNegative()
                || leadTime.getNano() != 0 || leadTime.compareTo(MAX_LEAD_TIME) > 0) {
            throw new IllegalArgumentException(
                    "Reminder lead time must be a whole number of seconds between 1 second and 7 days"
            );
        }
        leadSeconds = Math.toIntExact(leadTime.toSeconds());
    }

    /**
     * Creates one batch for unstarted schedules whose reminder is due within
     * the look-ahead window. Existing candidates are skipped on every run.
     */
    int materializeUpcoming(Instant asOf, Duration lookAhead) {
        Instant scanTime = asOf.truncatedTo(ChronoUnit.MICROS);
        Instant latestStart = asOf.plus(lookAhead).plusSeconds(leadSeconds)
                .truncatedTo(ChronoUnit.MICROS);
        return jdbc.update(
                """
                WITH upcoming AS (
                    SELECT s.id, s.version, s.starts_at
                    FROM work_schedule s
                    WHERE s.status = 'SCHEDULED' AND s.starts_at > ? AND s.starts_at <= ?
                      AND NOT EXISTS (
                          SELECT 1 FROM schedule_reminder_candidate r
                          WHERE r.schedule_id = s.id
                            AND r.schedule_version = s.version
                            AND r.lead_seconds = ?
                      )
                    ORDER BY s.starts_at, s.id
                    LIMIT ?
                )
                INSERT INTO schedule_reminder_candidate (
                    schedule_id, schedule_version, lead_seconds, due_at
                )
                SELECT id, version, ?, starts_at - (? * INTERVAL '1 second')
                FROM upcoming
                ON CONFLICT (schedule_id, schedule_version, lead_seconds) DO NOTHING
                """,
                scanTime.atOffset(ZoneOffset.UTC), latestStart.atOffset(ZoneOffset.UTC),
                leadSeconds, MATERIALIZATION_BATCH_SIZE, leadSeconds, leadSeconds
        );
    }
    /** Materializes the visible scheduled version once for this lead time. */
    boolean materialize(UUID scheduleId) {
        Objects.requireNonNull(scheduleId, "scheduleId is required");
        return jdbc.update(
                """
                INSERT INTO schedule_reminder_candidate (
                    schedule_id, schedule_version, lead_seconds, due_at
                )
                SELECT id, version, ?, starts_at - (? * INTERVAL '1 second')
                FROM work_schedule
                WHERE id = ? AND status = 'SCHEDULED'
                ON CONFLICT (schedule_id, schedule_version, lead_seconds) DO NOTHING
                """,
                leadSeconds, leadSeconds, scheduleId
        ) == 1;
    }

    List<ScheduleReminderClaim> claimDue(int batchSize, Duration lease) {
        Objects.requireNonNull(lease, "lease is required");
        if (batchSize < 1 || batchSize > MAX_RESULTS) {
            throw new IllegalArgumentException("Claim batch size must be between 1 and 100");
        }
        if (lease.isZero() || lease.isNegative() || lease.getNano() != 0
                || lease.compareTo(Duration.ofMinutes(15)) > 0) {
            throw new IllegalArgumentException("Claim lease must be a whole number of seconds between 1 and 900");
        }

        return List.copyOf(jdbc.query(
                """
                WITH eligible AS (
                    SELECT r.schedule_id, r.schedule_version, r.lead_seconds, s.starts_at, s.time_zone
                    FROM schedule_reminder_candidate r
                    JOIN work_schedule s ON s.id = r.schedule_id AND s.version = r.schedule_version
                    WHERE r.lead_seconds = ? AND r.due_at <= statement_timestamp()
                      AND r.completed_at IS NULL
                      AND (r.claim_expires_at IS NULL OR r.claim_expires_at <= statement_timestamp())
                      AND s.status = 'SCHEDULED' AND s.starts_at > statement_timestamp()
                    ORDER BY r.due_at, r.schedule_id
                    LIMIT ?
                    FOR UPDATE OF r SKIP LOCKED
                ), claimed AS (
                    UPDATE schedule_reminder_candidate r
                    SET claim_token = gen_random_uuid(),
                        claim_expires_at = LEAST(e.starts_at, statement_timestamp() + (? * INTERVAL '1 second'))
                    FROM eligible e
                    WHERE (r.schedule_id, r.schedule_version, r.lead_seconds) =
                          (e.schedule_id, e.schedule_version, e.lead_seconds)
                    RETURNING r.schedule_id AS id, r.schedule_version AS version, r.due_at,
                              e.starts_at, e.time_zone, r.claim_token, r.claim_expires_at
                )
                SELECT * FROM claimed ORDER BY due_at, id
                """,
                (rows, rowNumber) -> new ScheduleReminderClaim(
                        readCandidate(rows),
                        rows.getObject("claim_token", UUID.class),
                        rows.getObject("claim_expires_at", OffsetDateTime.class).toInstant()
                ),
                leadSeconds, batchSize, lease.toSeconds()
        ));
    }

    boolean complete(ScheduleReminderClaim claim) {
        return settle(claim, true);
    }

    boolean release(ScheduleReminderClaim claim) {
        return settle(claim, false);
    }

    private boolean settle(ScheduleReminderClaim claim, boolean complete) {
        Objects.requireNonNull(claim, "claim is required");
        ScheduleReminderCandidate candidate = claim.candidate();
        return jdbc.update(
                """
                WITH owned AS (
                    SELECT schedule_id, schedule_version, lead_seconds
                    FROM schedule_reminder_candidate
                    WHERE schedule_id = ? AND schedule_version = ? AND lead_seconds = ?
                      AND claim_token = ?
                    FOR UPDATE SKIP LOCKED
                )
                UPDATE schedule_reminder_candidate r
                SET claim_token = NULL, claim_expires_at = NULL,
                    completed_at = CASE WHEN ? THEN clock_timestamp() END
                FROM owned o
                WHERE (r.schedule_id, r.schedule_version, r.lead_seconds) =
                      (o.schedule_id, o.schedule_version, o.lead_seconds)
                  AND r.claim_expires_at > clock_timestamp()
                  AND (NOT ? OR EXISTS (
                      SELECT 1 FROM work_schedule s
                      WHERE s.id = r.schedule_id AND s.version = r.schedule_version
                        AND s.status = 'SCHEDULED' AND s.starts_at > clock_timestamp()
                  ))
                """,
                candidate.scheduleId(), candidate.scheduleVersion(), leadSeconds, claim.token(),
                complete, complete
        ) == 1;
    }

    private static ScheduleReminderCandidate readCandidate(ResultSet rows) throws SQLException {
        return new ScheduleReminderCandidate(
                rows.getObject("id", UUID.class),
                rows.getLong("version"),
                rows.getObject("starts_at", OffsetDateTime.class).toInstant(),
                rows.getString("time_zone"),
                rows.getObject("due_at", OffsetDateTime.class).toInstant()
        );
    }
    /**
     * Reads candidates due by asOf whose work has yet to start. The window is
     * exclusive at the lower bound so callers can inspect narrow ranges.
     */
    List<ScheduleReminderCandidate> findDue(Instant after, Instant asOf) {
        Objects.requireNonNull(after, "after is required");
        Objects.requireNonNull(asOf, "asOf is required");
        if (!asOf.isAfter(after)) {
            throw new IllegalArgumentException("asOf must be after after");
        }

        var lowerBound = after.truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC);
        var upperBound = asOf.truncatedTo(ChronoUnit.MICROS).atOffset(ZoneOffset.UTC);
        List<ScheduleReminderCandidate> candidates = jdbc.query(
                """
                SELECT s.id, s.version, s.starts_at, s.time_zone, r.due_at
                FROM schedule_reminder_candidate r
                JOIN work_schedule s ON s.id = r.schedule_id AND s.version = r.schedule_version
                WHERE r.lead_seconds = ? AND r.due_at > ? AND r.due_at <= ?
                  AND r.completed_at IS NULL
                  AND s.status = 'SCHEDULED' AND s.starts_at > ?
                ORDER BY r.due_at, s.id
                LIMIT ?
                """,
                (rows, rowNumber) -> readCandidate(rows),
                leadSeconds, lowerBound, upperBound,
                upperBound, MAX_RESULTS + 1
        );
        if (candidates.size() > MAX_RESULTS) {
            throw new IllegalStateException("Reminder window contains more than 100 candidates");
        }
        return List.copyOf(candidates);
    }
}