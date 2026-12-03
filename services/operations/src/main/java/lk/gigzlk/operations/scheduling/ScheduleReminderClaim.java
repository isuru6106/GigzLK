package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

/** Exclusive, time-bounded ownership of a specific reminder candidate. */
record ScheduleReminderClaim(
        ScheduleReminderCandidate candidate,
        UUID token,
        Instant expiresAt
) {
}