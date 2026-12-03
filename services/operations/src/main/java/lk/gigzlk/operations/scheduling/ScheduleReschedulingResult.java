package lk.gigzlk.operations.scheduling;

import java.util.UUID;

/** A saved rescheduling outcome, whose version may be older than the current row. */
public record ScheduleReschedulingResult(UUID scheduleId, long version) {
}