package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;

public record CreateScheduleCommand(
        String callerId,
        UUID requestId,
        String assignmentId,
        Instant startsAt,
        Instant endsAt,
        String timeZone
) {

    public CreateScheduleCommand {
        requireReference(callerId, 100, "callerId");
        requireReference(assignmentId, 200, "assignmentId");

        if (requestId == null) {
            throw new IllegalArgumentException("requestId is required");
        }

        requireInterval(startsAt, endsAt, timeZone);
    }

    static void requireInterval(Instant startsAt, Instant endsAt, String timeZone) {
        requireInstant(startsAt, "startsAt");
        requireInstant(endsAt, "endsAt");

        if (!endsAt.isAfter(startsAt)) {
            throw new IllegalArgumentException(
                    "endsAt must be after startsAt"
            );
        }

        if (timeZone == null
                || timeZone.length() > 100
                || !ZoneId.getAvailableZoneIds().contains(timeZone)) {
            throw new IllegalArgumentException("Invalid IANA time zone");
        }
    }

    static void requireReference(
            String value,
            int maximumLength,
            String field
    ) {
        if (value == null
                || value.isBlank()
                || value.length() > maximumLength
                || !value.equals(value.strip())
                || value.codePoints().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("Invalid " + field);
        }
    }

    private static void requireInstant(Instant value, String field) {
        if (value == null) {
            throw new IllegalArgumentException(field + " is required");
        }

        if (value.getNano() % 1_000 != 0) {
            throw new IllegalArgumentException(
                    field + " must have at most microsecond precision"
            );
        }

        if (value.isBefore(Instant.parse("0001-01-01T00:00:00Z"))
                || !value.isBefore(
                        Instant.parse("+10000-01-01T00:00:00Z")
                )) {
            throw new IllegalArgumentException(
                    field + " is outside the supported date range"
            );
        }
    }
}