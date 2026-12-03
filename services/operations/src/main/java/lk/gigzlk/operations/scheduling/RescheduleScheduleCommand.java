package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

public record RescheduleScheduleCommand(
        String callerId,
        UUID requestId,
        UUID scheduleId,
        long expectedVersion,
        Instant startsAt,
        Instant endsAt,
        String timeZone
) {
    public RescheduleScheduleCommand {
        CreateScheduleCommand.requireReference(callerId, 100, "callerId");
        if (requestId == null || scheduleId == null) {
            throw new IllegalArgumentException("requestId and scheduleId are required");
        }
        if (expectedVersion < 0 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException("Invalid expectedVersion");
        }
        CreateScheduleCommand.requireInterval(startsAt, endsAt, timeZone);
    }
}