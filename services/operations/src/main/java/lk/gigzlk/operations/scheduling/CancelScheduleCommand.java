package lk.gigzlk.operations.scheduling;

import java.util.UUID;

public record CancelScheduleCommand(
        String callerId,
        UUID requestId,
        UUID scheduleId,
        long expectedVersion
) {
    public CancelScheduleCommand {
        if (callerId == null
                || callerId.isBlank()
                || callerId.length() > 100
                || !callerId.equals(callerId.strip())
                || callerId.codePoints().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("Invalid callerId");
        }

        if (requestId == null) {
            throw new IllegalArgumentException("requestId is required");
        }

        if (scheduleId == null) {
            throw new IllegalArgumentException("scheduleId is required");
        }

        if (expectedVersion < 0 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException("Invalid expectedVersion");
        }
    }
}