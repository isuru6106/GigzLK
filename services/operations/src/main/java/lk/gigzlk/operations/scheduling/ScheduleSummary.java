package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

public record ScheduleSummary(
        UUID id,
        String assignmentId,
        Instant startsAt,
        Instant endsAt,
        String timeZone,
        WorkSchedule.Status status,
        long version
) {
}