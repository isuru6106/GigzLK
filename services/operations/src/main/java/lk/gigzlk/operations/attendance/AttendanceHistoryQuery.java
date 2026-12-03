package lk.gigzlk.operations.attendance;

import java.time.Instant;

import lk.gigzlk.operations.scheduling.ScheduleListQuery;

/** Half-open window over recorded check-in timestamps for one assignment. */
public record AttendanceHistoryQuery(String assignmentId, Instant from, Instant until) {
    public AttendanceHistoryQuery {
        // Use the same assignment and time-window bounds as schedule listing.
        new ScheduleListQuery(assignmentId, from, until);
    }
}