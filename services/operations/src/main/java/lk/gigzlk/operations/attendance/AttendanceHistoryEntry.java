package lk.gigzlk.operations.attendance;

import java.time.Instant;
import java.util.UUID;

public record AttendanceHistoryEntry(UUID scheduleId, Instant checkedInAt, Instant checkedOutAt) {
}