package lk.gigzlk.operations.scheduling;

import java.time.Duration;
import java.time.Instant;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class ScheduleListQueryTests {

    private final Instant from =
            Instant.parse("2026-12-03T00:00:00Z");

    @Test
    void acceptsMaximumWindow() {
        assertDoesNotThrow(() -> new ScheduleListQuery(
                "assignment", from, from.plus(Duration.ofDays(93))
        ));
    }

    @Test
    void rejectsWindowAboveMaximumByOneMicrosecond() {
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        "assignment",
                        from,
                        from.plus(Duration.ofDays(93)).plusNanos(1_000)
                ));
    }

    @Test
    void rejectsEmptyOrReversedWindows() {
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery("assignment", from, from));
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        "assignment", from, from.minusSeconds(1)
                ));
    }

    @Test
    void rejectsMissingTimes() {
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery("assignment", null, from));
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery("assignment", from, null));
    }

    @Test
    void rejectsInvalidAssignmentReferences() {
        for (String invalid : new String[]{
                "", " ", " assignment", "assignment ",
                "assignment\nvalue", "a".repeat(201)
        }) {
            assertThrows(IllegalArgumentException.class,
                    () -> new ScheduleListQuery(
                            invalid, from, from.plusSeconds(1)
                    ));
        }

        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        null, from, from.plusSeconds(1)
                ));
    }

    @Test
    void rejectsSubMicrosecondPrecisionAtEitherBoundary() {
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        "assignment", from.plusNanos(1), from.plusSeconds(1)
                ));
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        "assignment", from, from.plusSeconds(1).plusNanos(1)
                ));
    }

    @Test
    void rejectsDatesOutsideSupportedRange() {
        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        "assignment",
                        Instant.parse("0000-12-31T23:59:59Z"),
                        Instant.parse("0001-01-01T00:00:00Z")
                ));

        assertThrows(IllegalArgumentException.class,
                () -> new ScheduleListQuery(
                        "assignment",
                        Instant.parse("9999-12-31T23:59:59Z"),
                        Instant.parse("+10000-01-01T00:00:00Z")
                ));
    }
}