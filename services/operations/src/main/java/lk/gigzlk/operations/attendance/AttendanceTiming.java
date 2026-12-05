package lk.gigzlk.operations.attendance;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;

/** Evaluates recorded attendance timing using elapsed time since the planned start. */
public enum AttendanceTiming {
    EARLY,
    ON_TIME,
    WITHIN_GRACE,
    LATE,
    NOT_STARTED,
    AWAITING_CHECK_IN,
    GRACE_ELAPSED;

    /**
     * Evaluates the record as of a specific instant. A check-in after that
     * instant is outside the observation window. The grace deadline is inclusive.
     */
    public static AttendanceTiming evaluate(
            Instant plannedStart, Instant asOf, Optional<Instant> checkedInAt, Duration grace
    ) {
        Objects.requireNonNull(plannedStart, "plannedStart is required");
        Objects.requireNonNull(asOf, "asOf is required");
        Objects.requireNonNull(checkedInAt, "checkedInAt is required");
        Objects.requireNonNull(grace, "grace is required");
        if (grace.isNegative()) {
            throw new IllegalArgumentException("Grace duration cannot be negative");
        }

        var observedCheckIn = checkedInAt.filter(time -> !time.isAfter(asOf));
        if (observedCheckIn.isEmpty()) {
            if (asOf.isBefore(plannedStart)) {
                return NOT_STARTED;
            }
            return Duration.between(plannedStart, asOf).compareTo(grace) <= 0
                    ? AWAITING_CHECK_IN : GRACE_ELAPSED;
        }

        Duration elapsed = Duration.between(plannedStart, observedCheckIn.get());
        if (elapsed.isNegative()) {
            return EARLY;
        }
        if (elapsed.isZero()) {
            return ON_TIME;
        }
        return elapsed.compareTo(grace) <= 0 ? WITHIN_GRACE : LATE;
    }
}