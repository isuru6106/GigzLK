package lk.gigzlk.operations.scheduling;

import java.time.ZoneId;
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
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    ReminderHandoffPreparation(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc=jdbc;tx=new TransactionTemplate(manager);tx.setTimeout(15);
    }
    Prepared prepare(ScheduleReminderClaim claim, int leadSeconds, UUID recipient, String channel, Authority authority) {
        Objects.requireNonNull(claim);Objects.requireNonNull(recipient);Objects.requireNonNull(authority);
        var candidate=claim.candidate();
        if(!Set.of("EMAIL","INBOX").contains(channel) || leadSeconds<1 || leadSeconds>604800
                || candidate.timeZone().length()>100 || candidate.scheduleVersion()<0
                || !candidate.dueAt().equals(candidate.startsAt().minusSeconds(leadSeconds)))
            throw new IllegalArgumentException("Invalid bounded reminder preparation");
        ZoneId.of(candidate.timeZone());
        authority.requireRecipient(candidate,recipient,channel);
        var result=tx.execute(status -> {
            // Lock schedule before checking its exact version; never dispatch on a stale claim.
            var eligible=jdbc.queryForList("""
                SELECT s.id FROM work_schedule s JOIN schedule_reminder_candidate r ON r.schedule_id=s.id
                WHERE s.id=? AND s.version=? AND s.status='SCHEDULED' AND s.starts_at>clock_timestamp()
                AND r.schedule_version=s.version AND r.lead_seconds=? AND r.claim_token=?
                AND r.claim_expires_at>clock_timestamp() AND r.completed_at IS NULL
                AND s.starts_at=? AND s.time_zone=?
                FOR UPDATE OF s,r
                """,candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,claim.token(),candidate.startsAt().atOffset(java.time.ZoneOffset.UTC),candidate.timeZone());
            if(eligible.isEmpty()) throw new AccessDeniedException("Reminder claim unavailable");
            authority.requireRecipient(candidate,recipient,channel);
            var existing=jdbc.queryForList("SELECT operation_id,starts_at,time_zone FROM schedule_reminder_handoff WHERE schedule_id=? AND schedule_version=? AND lead_seconds=? AND recipient_id=? AND channel=?",
                    candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,recipient,channel);
            UUID operation;
            if(existing.isEmpty()) {
                operation=UUID.randomUUID();
                jdbc.update("INSERT INTO schedule_reminder_handoff(operation_id,schedule_id,schedule_version,lead_seconds,recipient_id,channel,starts_at,time_zone) VALUES(?,?,?,?,?,?,?,?)",
                        operation,candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,recipient,channel,
                        candidate.startsAt().atOffset(java.time.ZoneOffset.UTC),candidate.timeZone());
            } else {
                var previous=existing.getFirst();
                if(!candidate.timeZone().equals(previous.get("time_zone"))) throw new IllegalStateException("Reminder binding changed");
                operation=(UUID)previous.get("operation_id");
            }
            authority.requireRecipient(candidate,recipient,channel);
            return new Prepared(operation,candidate.scheduleId(),candidate.scheduleVersion(),leadSeconds,recipient,channel);
        });
        authority.requireRecipient(candidate,recipient,channel);
        return result;
    }
}
