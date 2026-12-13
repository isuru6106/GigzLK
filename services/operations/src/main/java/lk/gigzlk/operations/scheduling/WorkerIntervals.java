package lk.gigzlk.operations.scheduling;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/** Must be used inside a transaction. Shared by schedules and replacement acceptance. */
public final class WorkerIntervals {
  private WorkerIntervals() {}

  public static void bindAssignment(JdbcTemplate jdbc, String assignment, UUID worker) {
    jdbc.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
        rows -> {},
        "assignment-worker:" + assignment);
    var existing =
        jdbc.queryForList(
            "SELECT worker_id FROM schedule_assignment_worker_binding WHERE assignment_id=?",
            assignment);
    if (!existing.isEmpty() && !worker.equals(existing.getFirst().get("worker_id")))
      throw new Overlap();
    if (jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE assignment_id=? AND (worker_id IS NULL OR"
                + " worker_id<>?)",
            Long.class,
            assignment,
            worker)
        > 0) throw new Overlap();
    if (existing.isEmpty())
      jdbc.update(
          "INSERT INTO schedule_assignment_worker_binding(assignment_id,worker_id) VALUES(?,?)",
          assignment,
          worker);
  }

  public static void lock(JdbcTemplate jdbc, UUID worker) {
    if (worker == null) throw new IllegalStateException("Verified worker binding unavailable");
    if (jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE worker_id IS NULL AND status='SCHEDULED'",
            Long.class)
        > 0)
      throw new IllegalStateException(
          "Legacy active worker bindings require authoritative verification");
    jdbc.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
        rows -> {},
        "worker-interval:" + worker);
  }

  public static void requireAvailable(
      JdbcTemplate jdbc, UUID worker, Instant start, Instant end, UUID ownClaim) {
    if (start == null || end == null || !end.isAfter(start))
      throw new IllegalArgumentException("Invalid interval");
    var count =
        jdbc.queryForObject(
            """
            SELECT count(*) FROM worker_interval_claim WHERE worker_id=? AND active
            AND starts_at < ? AND ends_at > ? AND (?::uuid IS NULL OR id<>?::uuid)
            """,
            Long.class,
            worker,
            Timestamp.from(end),
            Timestamp.from(start),
            ownClaim,
            ownClaim);
    if (count != null && count > 0) throw new Overlap();
  }

  public static final class Overlap extends RuntimeException {
    public Overlap() {
      super("Worker has conflicting active work");
    }
  }
}
