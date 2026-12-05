package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

/** A point-in-time Operations candidate for a future delivery integration. */
public record ScheduleReminderCandidate(
        UUID scheduleId,
        long scheduleVersion,
        Instant startsAt,
        String timeZone,
        Instant dueAt
) {
}