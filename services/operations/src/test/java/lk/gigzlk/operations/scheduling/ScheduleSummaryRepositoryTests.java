package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class ScheduleSummaryRepositoryTests {

    @Autowired
    private ScheduleSummaryRepository repository;

    @Autowired
    private WorkScheduleRepository schedules;

    @Autowired
    private JdbcTemplate jdbc;

    private final String assignment = "read-" + UUID.randomUUID();
    private final String otherAssignment = "read-other-" + UUID.randomUUID();

    private final Instant from =
            Instant.parse("2026-12-03T08:00:00Z");

    private final Instant until = from.plusSeconds(3600);

    @AfterEach
    void cleanUp() {
        jdbc.update(
                """
                DELETE FROM work_schedule
                WHERE assignment_id IN (?, ?)
                """,
                assignment,
                otherAssignment
        );
    }

    @Test
    void includesOverlapsButExcludesTouchingBoundariesAndOtherAssignments() {
        save(assignment, from.minusSeconds(120), from);
        save(assignment, until, until.plusSeconds(120));
        save(otherAssignment, from, until);

        WorkSchedule left = save(
                assignment, from.minusSeconds(60), from.plusSeconds(60)
        );
        WorkSchedule inside = save(
                assignment, from.plusSeconds(120), until.minusSeconds(120)
        );
        WorkSchedule right = save(
                assignment, until.minusSeconds(60), until.plusSeconds(60)
        );

        List<ScheduleSummary> results = repository.findOverlapping(query());

        assertEquals(
                List.of(left.getId(), inside.getId(), right.getId()),
                results.stream().map(ScheduleSummary::id).toList()
        );
    }

    @Test
    void includesScheduleEnclosingTheEntireWindow() {
        WorkSchedule enclosing = save(
                assignment,
                from.minusSeconds(3600),
                until.plusSeconds(3600)
        );

        assertEquals(
                List.of(enclosing.getId()),
                repository.findOverlapping(query()).stream()
                        .map(ScheduleSummary::id)
                        .toList()
        );
    }

    @Test
    void mapsCancelledScheduleAndVersion() {
        WorkSchedule schedule = save(assignment, from, until);
        schedule.cancel(Instant.parse("2026-12-02T01:00:00Z"));
        WorkSchedule cancelled = schedules.saveAndFlush(schedule);

        ScheduleSummary result =
                repository.findOverlapping(query()).getFirst();

        assertAll(
                () -> assertEquals(cancelled.getId(), result.id()),
                () -> assertEquals(assignment, result.assignmentId()),
                () -> assertEquals(from, result.startsAt()),
                () -> assertEquals(until, result.endsAt()),
                () -> assertEquals("Asia/Colombo", result.timeZone()),
                () -> assertEquals(
                        WorkSchedule.Status.CANCELLED, result.status()
                ),
                () -> assertEquals(
                        cancelled.getVersion().longValue(), result.version()
                )
        );
    }

    @Test
    void equalStartTimesUseDeterministicUuidOrdering() {
        UUID high = UUID.fromString(
                "ffffffff-ffff-ffff-ffff-ffffffffffff"
        );
        UUID low = UUID.fromString(
                "00000000-0000-0000-0000-000000000001"
        );

        WorkSchedule first = save(assignment, from, until);
        WorkSchedule second = save(assignment, from, until);

        jdbc.update(
                "UPDATE work_schedule SET id = ? WHERE id = ?",
                high, first.getId()
        );
        jdbc.update(
                "UPDATE work_schedule SET id = ? WHERE id = ?",
                low, second.getId()
        );

        assertEquals(
                List.of(low, high),
                repository.findOverlapping(query()).stream()
                        .map(ScheduleSummary::id)
                        .toList()
        );
    }

    @Test
    void readsOnlyOneHundredAndOneRowsForOverflowDetection() {
        for (int i = 0; i < 102; i++) {
            save(
                    assignment,
                    from.plusSeconds(i),
                    until.plusSeconds(i)
            );
        }

        List<ScheduleSummary> results =
                repository.findOverlapping(query());

        assertEquals(101, results.size());
        assertEquals(from, results.getFirst().startsAt());
        assertEquals(from.plusSeconds(100), results.getLast().startsAt());
    }

    @Test
    void returnsEmptyListForAssignmentWithoutSchedules() {
        save(otherAssignment, from, until);

        assertTrue(repository.findOverlapping(query()).isEmpty());
    }

    private ScheduleListQuery query() {
        return new ScheduleListQuery(assignment, from, until);
    }

    private WorkSchedule save(
            String assignmentId,
            Instant startsAt,
            Instant endsAt
    ) {
        return schedules.saveAndFlush(WorkSchedule.create(
                assignmentId,
                startsAt,
                endsAt,
                "Asia/Colombo",
                Instant.parse("2026-12-02T00:00:00Z")
        ));
    }
}