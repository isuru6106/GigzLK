package lk.gigzlk.operations.scheduling;

import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Durable per-recipient operation custody. No Notification I/O, destination or dispatch grant. */
@Service
class ReminderHandoffPreparation {
    interface Authority { void requireRecipient(ScheduleReminderCandidate candidate, UUID recipient, String channel); }
    record Prepared(UUID operationId, UUID scheduleId, long revision, int leadSeconds, UUID recipient, String channel) {}
    private record LockedWorker(String assignmentId, UUID workerId) {}
    // Used only by fresh statements AFTER locking, never as the locking query's predicate.
    private static final String CURRENT_CLAIM = """
            FROM work_schedule s JOIN schedule_reminder_candidate r ON r.schedule_id=s.id
            WHERE s.id=? AND s.version=? AND r.schedule_version=s.version
              AND r.lead_seconds=? AND r.claim_token=? AND r.claim_expires_at=?
              AND r.claim_expires_at>clock_timestamp() AND r.completed_at IS NULL
              AND r.due_at=? AND r.due_at<=clock_timestamp()
              AND s.status='SCHEDULED' AND s.starts_at>clock_timestamp()
              AND s.starts_at=? AND s.time_zone=? AND s.assignment_id=? AND s.worker_id=?
            """;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    ReminderHandoffPreparation(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc=jdbc;tx=new TransactionTemplate(manager);tx.setTimeout(15);
    }
    Prepared prepare(ScheduleReminderClaim claim, int leadSeconds, UUID recipient, String channel, Authority authority) {
        Objects.requireNonNull(claim);Objects.requireNonNull(recipient);Objects.requireNonNull(authority);
        Objects.requireNonNull(claim.token());Objects.requireNonNull(claim.expiresAt());
        var candidate=claim.candidate();
        if(!Set.of("EMAIL","INBOX").contains(channel) || leadSeconds<1 || leadSeconds>604800
                || candidate.timeZone().length()>100 || candidate.scheduleVersion()<0
                || !candidate.dueAt().equals(candidate.startsAt().minusSeconds(leadSeconds)))
            throw new IllegalArgumentException("Invalid bounded reminder preparation");
        ZoneId.of(candidate.timeZone());
        authority.requireRecipient(candidate,recipient,channel);
        var result=tx.execute(status -> {
            // Lock by durable row identity alone. A scan-time predicate can become stale while
            // FOR UPDATE waits, even when the blocker commits without changing the tuple.
            var locked=jdbc.query("""
                SELECT s.assignment_id,s.worker_id FROM work_schedule s
                JOIN schedule_reminder_candidate r ON r.schedule_id=s.id
                WHERE s.id=? AND r.schedule_version=? AND r.lead_seconds=?
                FOR UPDATE OF s,r
                """, (row,n) -> new LockedWorker(row.getString("assignment_id"),row.getObject("worker_id",UUID.class)),
                    candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds);
            if(locked.size()!=1 || locked.getFirst().workerId()==null)
                throw new AccessDeniedException("Reminder claim unavailable");
            var worker=locked.getFirst();
            requireCurrent(claim,leadSeconds,worker);
            authority.requireRecipient(candidate,recipient,channel);
            requireCurrent(claim,leadSeconds,worker);
            var existing=jdbc.queryForList("SELECT operation_id,starts_at,time_zone FROM schedule_reminder_handoff WHERE schedule_id=? AND schedule_version=? AND lead_seconds=? AND recipient_id=? AND channel=?",
                    candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,recipient,channel);
            UUID operation;
            if(existing.isEmpty()) {
                operation=UUID.randomUUID();
                var arguments=new ArrayList<Object>(List.of(operation,candidate.scheduleId(),candidate.scheduleVersion(),
                        leadSeconds,recipient,channel,candidate.startsAt().atOffset(ZoneOffset.UTC),candidate.timeZone()));
                Collections.addAll(arguments,currentArguments(claim,leadSeconds,worker));
                // Recheck in the INSERT itself, closing the time gap after callbacks/round trips.
                int inserted=jdbc.update("""
                        INSERT INTO schedule_reminder_handoff(operation_id,schedule_id,schedule_version,
                            lead_seconds,recipient_id,channel,starts_at,time_zone)
                        SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1
                        """+CURRENT_CLAIM+")",arguments.toArray());
                if(inserted!=1) throw new AccessDeniedException("Reminder claim unavailable");
            } else {
                var previous=existing.getFirst();
                if(!candidate.timeZone().equals(previous.get("time_zone"))) throw new IllegalStateException("Reminder binding changed");
                operation=(UUID)previous.get("operation_id");
            }
            authority.requireRecipient(candidate,recipient,channel);
            requireCurrent(claim,leadSeconds,worker);
            return new Prepared(operation,candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,recipient,channel);
        });
        authority.requireRecipient(candidate,recipient,channel);
        return result;
    }
    private Object[] currentArguments(ScheduleReminderClaim claim,int leadSeconds,LockedWorker worker) {
        var candidate=claim.candidate();
        return new Object[] {candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,claim.token(),
                claim.expiresAt().atOffset(ZoneOffset.UTC),candidate.dueAt().atOffset(ZoneOffset.UTC),
                candidate.startsAt().atOffset(ZoneOffset.UTC),candidate.timeZone(),worker.assignmentId(),worker.workerId()};
    }
    private void requireCurrent(ScheduleReminderClaim claim,int leadSeconds,LockedWorker worker) {
        if(!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 "+CURRENT_CLAIM+")",
                Boolean.class,currentArguments(claim,leadSeconds,worker))))
            throw new AccessDeniedException("Reminder claim unavailable");
    }
}
