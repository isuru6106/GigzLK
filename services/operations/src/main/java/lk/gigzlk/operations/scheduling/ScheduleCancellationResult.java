package lk.gigzlk.operations.scheduling;

import java.util.UUID;

/** A saved cancellation outcome, whose version may be older than the current row. */
public record ScheduleCancellationResult(UUID scheduleId, long version) {
}