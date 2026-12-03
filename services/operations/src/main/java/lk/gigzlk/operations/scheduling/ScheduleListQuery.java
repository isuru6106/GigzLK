package lk.gigzlk.operations.scheduling;

import java.time.Duration;
import java.time.Instant;

public record ScheduleListQuery(
        String assignmentId,
        Instant from,
        Instant until
) {
    public ScheduleListQuery {
        if (assignmentId == null
                || assignmentId.isBlank()
                || assignmentId.length() > 200
                || !assignmentId.equals(assignmentId.strip())
                || assignmentId.codePoints()
                        .anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("Invalid assignmentId");
        }

        requireInstant(from, "from");
        requireInstant(until, "until");

        if (!until.isAfter(from)) {
            throw new IllegalArgumentException("until must be after from");
        }

        // Internal resource bound; subject to API contract review.
        if (Duration.between(from, until)
                .compareTo(Duration.ofDays(93)) > 0) {
            throw new IllegalArgumentException(
                    "Schedule window must not exceed 93 days"
            );
        }
    }

    private static void requireInstant(Instant value, String field) {
        if (value == null) {
            throw new IllegalArgumentException(field + " is required");
        }

        if (value.getNano() % 1_000 != 0
                || value.isBefore(Instant.parse("0001-01-01T00:00:00Z"))
                || !value.isBefore(
                        Instant.parse("+10000-01-01T00:00:00Z")
                )) {
            throw new IllegalArgumentException(
                    field + " must be within years 1–9999 "
                            + "with at most microsecond precision"
            );
        }
    }
}