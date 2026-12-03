package lk.gigzlk.operations.attendance;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Optional;

import org.junit.jupiter.api.Test;

import static lk.gigzlk.operations.attendance.AttendanceTiming.*;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AttendanceTimingTests {

    private static final Instant START = Instant.parse("2026-12-03T03:00:00Z");
    private static final Duration GRACE = Duration.ofMinutes(10);
    private static final Instant DEADLINE = START.plus(GRACE);

    @Test
    void recordedArrivalUsesInclusiveGraceDeadline() {
        Instant asOf = DEADLINE.plusSeconds(60);
        assertEquals(EARLY, evaluate(START, asOf, Optional.of(START.minusNanos(1)), GRACE));
        assertEquals(ON_TIME, evaluate(START, asOf, Optional.of(START), GRACE));
        assertEquals(WITHIN_GRACE, evaluate(START, asOf, Optional.of(START.plusNanos(1)), GRACE));
        assertEquals(WITHIN_GRACE, evaluate(START, asOf, Optional.of(DEADLINE), GRACE));
        assertEquals(LATE, evaluate(START, asOf, Optional.of(DEADLINE.plusNanos(1)), GRACE));
    }

    @Test
    void missingArrivalIsAwaitingThroughTheDeadline() {
        assertEquals(NOT_STARTED, evaluate(START, START.minusNanos(1), Optional.empty(), GRACE));
        assertEquals(AWAITING_CHECK_IN, evaluate(START, START, Optional.empty(), GRACE));
        assertEquals(AWAITING_CHECK_IN, evaluate(START, DEADLINE, Optional.empty(), GRACE));
        assertEquals(GRACE_ELAPSED, evaluate(START, DEADLINE.plusNanos(1), Optional.empty(), GRACE));
    }

    @Test
    void futureCheckInDoesNotChangeTheEarlierObservation() {
        Instant recorded = DEADLINE.plusSeconds(1);
        assertEquals(GRACE_ELAPSED, evaluate(START, DEADLINE.plusNanos(1), Optional.of(recorded), GRACE));
        assertEquals(LATE, evaluate(START, recorded, Optional.of(recorded), GRACE));
    }

    @Test
    void zeroGraceAllowsOnlyTheStartInstantAndNegativeGraceIsRejected() {
        Instant afterStart = START.plusNanos(1);
        assertEquals(ON_TIME, evaluate(START, START, Optional.of(START), Duration.ZERO));
        assertEquals(LATE, evaluate(START, afterStart, Optional.of(afterStart), Duration.ZERO));
        assertEquals(AWAITING_CHECK_IN, evaluate(START, START, Optional.empty(), Duration.ZERO));
        assertEquals(GRACE_ELAPSED, evaluate(START, afterStart, Optional.empty(), Duration.ZERO));
        assertThrows(IllegalArgumentException.class,
                () -> evaluate(START, START, Optional.empty(), Duration.ofSeconds(-1)));
    }

    @Test
    void springForwardGraceUsesElapsedMinutesAcrossTheMissingHour() {
        var zone = ZoneId.of("America/New_York");
        Instant start = ZonedDateTime.of(2026, 3, 8, 1, 55, 0, 0, zone).toInstant();
        Instant checkIn = ZonedDateTime.of(2026, 3, 8, 3, 5, 0, 0, zone).toInstant();
        assertEquals(WITHIN_GRACE, evaluate(start, checkIn, Optional.of(checkIn), GRACE));
        assertEquals(LATE, evaluate(start, checkIn, Optional.of(checkIn), GRACE.minusSeconds(1)));
    }

    @Test
    void fallBackGraceUsesElapsedMinutesAcrossTheRepeatedHour() {
        var zone = ZoneId.of("America/New_York");
        Instant start = ZonedDateTime.of(2026, 11, 1, 1, 55, 0, 0, zone)
                .withEarlierOffsetAtOverlap().toInstant();
        Instant checkIn = ZonedDateTime.of(2026, 11, 1, 1, 5, 0, 0, zone)
                .withLaterOffsetAtOverlap().toInstant();
        assertEquals(WITHIN_GRACE, evaluate(start, checkIn, Optional.of(checkIn), GRACE));
        assertEquals(LATE, evaluate(start, checkIn, Optional.of(checkIn), GRACE.minusSeconds(1)));
    }
}