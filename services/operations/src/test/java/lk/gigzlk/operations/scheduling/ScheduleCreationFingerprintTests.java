package lk.gigzlk.operations.scheduling;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ScheduleCreationFingerprintTests {

    private static final UUID REQUEST_ID =
            UUID.fromString("abcdef00-0000-4000-8000-000000000001");

    private static final Instant START =
            Instant.parse("2026-12-02T03:30:00Z");

    private static final Instant END =
            Instant.parse("2026-12-02T11:30:00Z");

    private static CreateScheduleCommand original() {
        return new CreateScheduleCommand(
                "synthetic-caller",
                REQUEST_ID,
                "synthetic-assignment",
                START,
                END,
                "Asia/Colombo"
        );
    }

    @Test
    void producesStableLowercaseSha256Fingerprint() {
        String first = ScheduleCreationFingerprint.calculate(original());
        String second = ScheduleCreationFingerprint.calculate(original());

        assertEquals(first, second);
        assertTrue(first.matches("[0-9a-f]{64}"));
    }

    @Test
    void detectsChangesToEveryCommandField() {
        String expected = ScheduleCreationFingerprint.calculate(original());

        List<CreateScheduleCommand> changedCommands = List.of(
                new CreateScheduleCommand(
                        "another-caller", REQUEST_ID,
                        "synthetic-assignment", START, END, "Asia/Colombo"
                ),
                new CreateScheduleCommand(
                        "synthetic-caller",
                        UUID.fromString(
                                "abcdef00-0000-4000-8000-000000000002"
                        ),
                        "synthetic-assignment", START, END, "Asia/Colombo"
                ),
                new CreateScheduleCommand(
                        "synthetic-caller", REQUEST_ID,
                        "another-assignment", START, END, "Asia/Colombo"
                ),
                new CreateScheduleCommand(
                        "synthetic-caller", REQUEST_ID,
                        "synthetic-assignment",
                        START.plusSeconds(1), END, "Asia/Colombo"
                ),
                new CreateScheduleCommand(
                        "synthetic-caller", REQUEST_ID,
                        "synthetic-assignment",
                        START, END.plusSeconds(1), "Asia/Colombo"
                ),
                new CreateScheduleCommand(
                        "synthetic-caller", REQUEST_ID,
                        "synthetic-assignment", START, END, "Asia/Tokyo"
                )
        );

        for (int index = 0; index < changedCommands.size(); index++) {
            assertNotEquals(
                    expected,
                    ScheduleCreationFingerprint.calculate(
                            changedCommands.get(index)
                    ),
                    "Changed field at index " + index
            );
        }
    }

    @Test
    void treatsEquivalentInstantRepresentationsIdentically() {
        CreateScheduleCommand equivalent = new CreateScheduleCommand(
                "synthetic-caller",
                REQUEST_ID,
                "synthetic-assignment",
                Instant.parse("2026-12-02T03:30:00.000000Z"),
                Instant.parse("2026-12-02T11:30:00.000000Z"),
                "Asia/Colombo"
        );

        assertEquals(
                ScheduleCreationFingerprint.calculate(original()),
                ScheduleCreationFingerprint.calculate(equivalent)
        );
    }

    @Test
    void distinguishesFieldBoundaries() {
        CreateScheduleCommand first = new CreateScheduleCommand(
                "ab", REQUEST_ID, "c", START, END, "Asia/Colombo"
        );

        CreateScheduleCommand second = new CreateScheduleCommand(
                "a", REQUEST_ID, "bc", START, END, "Asia/Colombo"
        );

        assertNotEquals(
                ScheduleCreationFingerprint.calculate(first),
                ScheduleCreationFingerprint.calculate(second)
        );
    }

    @Test
    void rejectsMissingCommand() {
        assertThrows(
                NullPointerException.class,
                () -> ScheduleCreationFingerprint.calculate(null)
        );
    }
}