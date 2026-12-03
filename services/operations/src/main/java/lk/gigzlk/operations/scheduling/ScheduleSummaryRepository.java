package lk.gigzlk.operations.scheduling;

import java.sql.Timestamp;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class ScheduleSummaryRepository {

    private final JdbcTemplate jdbc;

    public ScheduleSummaryRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // Internal persistence operation; authorization belongs in the service.
    public List<ScheduleSummary> findOverlapping(ScheduleListQuery query) {
        Objects.requireNonNull(query, "query is required");

        return List.copyOf(jdbc.query(
                """
                SELECT id, assignment_id, starts_at, ends_at,
                       time_zone, status, version
                FROM work_schedule
                WHERE assignment_id = ?
                  AND starts_at < ?
                  AND ends_at > ?
                ORDER BY starts_at ASC, id ASC
                LIMIT 101
                """,
                (resultSet, rowNumber) -> new ScheduleSummary(
                        resultSet.getObject("id", UUID.class),
                        resultSet.getString("assignment_id"),
                        resultSet.getTimestamp("starts_at").toInstant(),
                        resultSet.getTimestamp("ends_at").toInstant(),
                        resultSet.getString("time_zone"),
                        WorkSchedule.Status.valueOf(
                                resultSet.getString("status")
                        ),
                        resultSet.getLong("version")
                ),
                query.assignmentId(),
                Timestamp.from(query.until()),
                Timestamp.from(query.from())
        ));
    }
}