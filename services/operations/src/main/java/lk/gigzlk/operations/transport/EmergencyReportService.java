package lk.gigzlk.operations.transport;

import java.util.UUID;
import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class EmergencyReportService {
  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;

  public EmergencyReportService(JdbcTemplate jdbc, PlatformTransactionManager manager) {
    this.jdbc = jdbc;
    this.tx = new TransactionTemplate(manager);
    this.tx.setTimeout(15);
  }

  public UUID report(
      OpsMutationAuthority.Admission admission,
      ScheduleVerifiedPrincipal principal,
      UUID assignment,
      UUID request,
      String description) {
    if (description == null
        || description.isBlank()
        || description.codePointCount(0, description.length()) > 2000
        || description.codePoints().anyMatch(Character::isISOControl))
      throw new IllegalArgumentException();
    final String action = "REPORT_EMERGENCY";
    OpsMutationAuthority.current(admission, principal, action, assignment);
    var id =
        tx.execute(
            status -> {
              jdbc.query(
                  "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                  rows -> {},
                  "emergency:" + principal.callerScope() + ":" + request);
              OpsMutationAuthority.current(admission, principal, action, assignment);
              var existing =
                  jdbc.query(
                      "SELECT id,assignment_id,description FROM emergency_incident_report WHERE"
                          + " caller_scope=? AND request_id=?",
                      (row, n) ->
                          new Object[] {
                            row.getObject(1, UUID.class),
                            row.getObject(2, UUID.class),
                            row.getString(3)
                          },
                      principal.callerScope(),
                      request);
              if (!existing.isEmpty()) {
                var row = existing.getFirst();
                if (!assignment.equals(row[1]) || !description.equals(row[2])) throw new Conflict();
                return (UUID) row[0];
              }
              jdbc.query(
                  "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                  rows -> {},
                  "emergency-assignment:" + assignment);
              OpsMutationAuthority.current(admission, principal, action, assignment);
              var created = UUID.randomUUID();
              jdbc.update(
                  "INSERT INTO"
                      + " emergency_incident_report(id,caller_scope,request_id,assignment_id,description)"
                      + " VALUES (?,?,?,?,?)",
                  created,
                  principal.callerScope(),
                  request,
                  assignment,
                  description);
              jdbc.update(
                  "INSERT INTO emergency_report_outbox(event_id,incident_id,event_type) VALUES"
                      + " (?,?,'emergency.report.received')",
                  UUID.randomUUID(),
                  created);
              return created;
            });
    OpsMutationAuthority.current(admission, principal, action, assignment);
    admission.requireDisclosure(action, assignment);
    OpsMutationAuthority.current(admission, principal, action, assignment);
    return id;
  }

  public static final class Conflict extends RuntimeException {}
}
