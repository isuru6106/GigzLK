package lk.gigzlk.operations.scheduling;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class CreateScheduleCommandTests {

    private static final UUID REQUEST_ID =
            UUID.fromString("abcdef00-0000-4000-8000-000000000001");

    private static final Instant START =
            Instant.parse("2026-12-02T03:30:00Z");

    private static final Instant END =
            Instant.parse("2026-12-02T11:30:00Z");

    @Test
    void acceptsValidInputWithoutChangingIt() {
        CreateScheduleCommand command = command(
                "synthetic-caller",
                REQUEST_ID,
                "synthetic-assignment",
                START,
                END,
                "Asia/Colombo"
        );

        assertAll(
                () -> assertEquals("synthetic-caller", command.callerId()),
                () -> assertEquals(REQUEST_ID, command.requestId()),
                () -> assertEquals(
                        "synthetic-assignment", command.assignmentId()
                ),
                () -> assertEquals(START, command.startsAt()),
                () -> assertEquals(END, command.endsAt()),
                () -> assertEquals("Asia/Colombo", command.timeZone())
        );
    }

    @Test
    void rejectsInvalidCallerReferences() {
        for (String caller : new String[]{
                null, "", " ", " caller", "caller ",
                "caller\nvalue", "x".repeat(101)
        }) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> command(
                            caller, REQUEST_ID, "assignment",
                            START, END, "Asia/Colombo"
                    )
            );
        }
    }

    @Test
    void rejectsInvalidAssignmentReferences() {
        for (String assignment : new String[]{
                null, "", " ", " assignment", "assignment ",
                "assignment\tvalue", "x".repeat(201)
        }) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> command(
                            "caller", REQUEST_ID, assignment,
                            START, END, "Asia/Colombo"
                    )
            );
        }
    }

    @Test
    void rejectsMissingRequestId() {
        assertThrows(
                IllegalArgumentException.class,
                () -> command(
                        "caller", null, "assignment",
                        START, END, "Asia/Colombo"
                )
        );
    }

    @Test
    void rejectsMissingInstants() {
        assertAll(
                () -> assertThrows(
                        IllegalArgumentException.class,
                        () -> command(
                                "caller", REQUEST_ID, "assignment",
                                null, END, "Asia/Colombo"
                        )
                ),
                () -> assertThrows(
                        IllegalArgumentException.class,
                        () -> command(
                                "caller", REQUEST_ID, "assignment",
                                START, null, "Asia/Colombo"
                        )
                )
        );
    }

    @Test
    void rejectsEqualOrReversedIntervals() {
        for (Instant end : new Instant[]{START, START.minusSeconds(1)}) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> command(
                            "caller", REQUEST_ID, "assignment",
                            START, end, "Asia/Colombo"
                    )
            );
        }
    }

    @Test
    void rejectsInvalidTimeZones() {
        for (String zone : new String[]{
                null, "", "Invalid/Zone", "+05:30",
                " Asia/Colombo", "Asia/Colombo ", "x".repeat(101)
        }) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> command(
                            "caller", REQUEST_ID, "assignment",
                            START, END, zone
                    )
            );
        }
    }

    @Test
    void acceptsMicrosecondPrecision() {
        Instant start = START.plusNanos(123_000);
        Instant end = END.plusNanos(456_000);

        CreateScheduleCommand command = command(
                "caller", REQUEST_ID, "assignment",
                start, end, "Asia/Colombo"
        );

        assertEquals(start, command.startsAt());
        assertEquals(end, command.endsAt());
    }

    @Test
    void rejectsSubMicrosecondPrecision() {
        assertAll(
                () -> assertThrows(
                        IllegalArgumentException.class,
                        () -> command(
                                "caller", REQUEST_ID, "assignment",
                                START.plusNanos(1), END, "Asia/Colombo"
                        )
                ),
                () -> assertThrows(
                        IllegalArgumentException.class,
                        () -> command(
                                "caller", REQUEST_ID, "assignment",
                                START, END.plusNanos(1), "Asia/Colombo"
                        )
                )
        );
    }

    @Test
    void rejectsDatesOutsideTheSupportedRange() {
        assertAll(
                () -> assertThrows(
                        IllegalArgumentException.class,
                        () -> command(
                                "caller", REQUEST_ID, "assignment",
                                Instant.parse("0000-12-31T23:59:59Z"),
                                END,
                                "Asia/Colombo"
                        )
                ),
                () -> assertThrows(
                        IllegalArgumentException.class,
                        () -> command(
                                "caller", REQUEST_ID, "assignment",
                                START,
                                Instant.parse("+10000-01-01T00:00:00Z"),
                                "Asia/Colombo"
                        )
                )
        );
    }

    private static CreateScheduleCommand command(
            String callerId,
            UUID requestId,
            String assignmentId,
            Instant startsAt,
            Instant endsAt,
            String timeZone
    ) {
        return new CreateScheduleCommand(
                callerId, requestId, assignmentId,
                startsAt, endsAt, timeZone
        );
    }
}