package lk.gigzlk.dispute;

import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * Internal read-only persistence primitive.
 *
 * Does not authenticate or authorize callers.
 * Future application callers must enforce authorization before lookup
 * and current disclosure permission before returning its result.
 *
 * Database failures propagate; they are not converted into missing cases.
 */
@Repository
@Profile("persistence")
public class DisputeCaseSummaryRepository {

    private final JdbcTemplate jdbc;

    public DisputeCaseSummaryRepository(JdbcTemplate jdbc) {
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
    }

    public Optional<DisputeCaseSummary> findById(UUID caseId) {
        Objects.requireNonNull(caseId, "caseId");

        var summaries = jdbc.query("""
            SELECT id,
                   assignment_id,
                   status,
                   version,
                   created_at,
                   updated_at
            FROM dispute.dispute_case
            WHERE id = ?
            """,
            (result, rowNumber) -> new DisputeCaseSummary(
                result.getObject("id", UUID.class),
                result.getString("assignment_id"),
                result.getString("status"),
                result.getLong("version"),
                result.getObject(
                    "created_at", OffsetDateTime.class
                ).toInstant(),
                result.getObject(
                    "updated_at", OffsetDateTime.class
                ).toInstant()
            ),
            caseId
        );

        if (summaries.isEmpty()) {
            return Optional.empty();
        }

        if (summaries.size() != 1) {
            throw new IllegalStateException(
                "Case summary lookup returned an unexpected row count"
            );
        }

        return Optional.of(summaries.getFirst());
    }
}