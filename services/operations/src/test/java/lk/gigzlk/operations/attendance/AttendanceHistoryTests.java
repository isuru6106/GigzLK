package lk.gigzlk.operations.attendance;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class AttendanceHistoryTests {

    private static final Instant FROM = Instant.parse("2026-12-03T03:00:00Z");
    private static final Instant UNTIL = FROM.plusSeconds(3600);
    private static final ScheduleVerifiedPrincipal WORKER =
            new ScheduleVerifiedPrincipal("synthetic-attendance-service", "synthetic-worker");

    @Autowired private JdbcTemplate jdbc;
    @Autowired private AttendanceHistoryService defaultService;

    private final String assignment = "synthetic-history-" + UUID.randomUUID();
    private final String otherAssignment = "synthetic-history-" + UUID.randomUUID();
    private final AttendanceHistoryQuery query = new AttendanceHistoryQuery(assignment, FROM, UNTIL);

    @AfterEach
    void cleanUp() {
        jdbc.update("""
                DELETE FROM schedule_attendance
                WHERE schedule_id IN (SELECT id FROM work_schedule WHERE assignment_id IN (?, ?))
                """, assignment, otherAssignment);
        jdbc.update("DELETE FROM work_schedule WHERE assignment_id IN (?, ?)", assignment, otherAssignment);
    }

    @Test
    void listsOnlyThisWorkersAssignmentAndUsesStoredCheckInBoundaries() {
        UUID open = fixture(assignment, WORKER.accountIdentity(), FROM, null, "SCHEDULED");
        Instant later = FROM.plusSeconds(5);
        UUID cancelled = fixture(assignment, WORKER.accountIdentity(), later, UNTIL, "CANCELLED");
        fixture(assignment, WORKER.accountIdentity(), FROM.minus(1, ChronoUnit.MICROS), null, "SCHEDULED");
        fixture(assignment, WORKER.accountIdentity(), UNTIL, null, "SCHEDULED");
        fixture(assignment, "another-worker", FROM, null, "SCHEDULED");
        fixture(otherAssignment, WORKER.accountIdentity(), FROM, null, "SCHEDULED");

        // Schedule times are outside the query window, as can happen after rescheduling.
        List<AttendanceHistoryEntry> results = service(allowed()).list(query);
        assertEquals(List.of(
                new AttendanceHistoryEntry(open, FROM, null),
                new AttendanceHistoryEntry(cancelled, later, UNTIL)
        ), results);
        assertThrows(UnsupportedOperationException.class, results::clear);
    }

    @Test
    void tiesUseScheduleIdOrder() {
        UUID first = fixture(assignment, WORKER.accountIdentity(), FROM, null, "SCHEDULED");
        UUID second = fixture(assignment, WORKER.accountIdentity(), FROM, null, "SCHEDULED");
        List<String> expected = List.of(first.toString(), second.toString()).stream().sorted().toList();
        assertEquals(expected, service(allowed()).list(query).stream()
                .map(entry -> entry.scheduleId().toString()).toList());
    }

    @Test
    void defaultDenialPreventsLookupAndDisclosureIsCheckedEvenWhenEmpty() {
        var deniedDatabase = mock(JdbcTemplate.class);
        AttendanceHistoryAuthorization denyAll = new AttendanceHistoryAuthorization() { };
        assertThrows(AccessDeniedException.class, () -> defaultService.list(query));
        assertThrows(AccessDeniedException.class,
                () -> new AttendanceHistoryService(deniedDatabase, denyAll).list(query));
        verifyNoInteractions(deniedDatabase);

        var checks = new AtomicInteger();
        var denyDisclosure = new AttendanceHistoryAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedQuery(AttendanceHistoryQuery requested) {
                assertEquals(query, requested);
                checks.incrementAndGet();
                return WORKER;
            }

            @Override
            public void requireAuthorizedDisclosure(
                    ScheduleVerifiedPrincipal principal, AttendanceHistoryQuery requested,
                    List<AttendanceHistoryEntry> entries
            ) {
                assertEquals(WORKER, principal);
                assertEquals(query, requested);
                assertTrue(entries.isEmpty());
                throw new AccessDeniedException("Synthetic disclosure denial");
            }
        };
        assertThrows(AccessDeniedException.class, () -> service(denyDisclosure).list(query));
        assertEquals(2, checks.get());
    }

    @Test
    void principalChangeBeforeDisclosureDeniesTheQuery() {
        fixture(assignment, WORKER.accountIdentity(), FROM, null, "SCHEDULED");
        var checks = new AtomicInteger();
        var changedPrincipal = new AttendanceHistoryAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedQuery(AttendanceHistoryQuery requested) {
                return checks.incrementAndGet() == 1 ? WORKER
                        : new ScheduleVerifiedPrincipal(WORKER.serviceIdentity(), "another-worker");
            }

            @Override
            public void requireAuthorizedDisclosure(
                    ScheduleVerifiedPrincipal principal, AttendanceHistoryQuery requested,
                    List<AttendanceHistoryEntry> entries
            ) {
                fail("A changed principal cannot receive a disclosure decision");
            }
        };
        assertThrows(AccessDeniedException.class, () -> service(changedPrincipal).list(query));
        assertEquals(2, checks.get());
    }

    @Test
    void rejectsWindowsOver93DaysAndResultsOver100AfterDisclosureAuthorization() {
        assertThrows(IllegalArgumentException.class,
                () -> new AttendanceHistoryQuery(assignment, FROM, FROM.plus(94, ChronoUnit.DAYS)));

        jdbc.update("""
                WITH inserted AS (
                    INSERT INTO work_schedule (worker_id,
                        id, assignment_id, starts_at, ends_at, time_zone, status, created_at, updated_at
                    )
                    SELECT gen_random_uuid(), gen_random_uuid(), ?, now(), now() + INTERVAL '1 hour', 'UTC', 'SCHEDULED', now(), now()
                    FROM generate_series(1, 101)
                    RETURNING id
                )
                INSERT INTO schedule_attendance (schedule_id, worker_identity, checked_in_at)
                SELECT id, ?, ? FROM inserted
                """, assignment, WORKER.accountIdentity(), Timestamp.from(FROM));
        assertThrows(AttendanceHistoryService.WindowTooLargeException.class,
                () -> service(allowed()).list(query));
        var deniedDisclosure = new AttendanceHistoryAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedQuery(AttendanceHistoryQuery requested) {
                return WORKER;
            }
        };
        assertThrows(AccessDeniedException.class, () -> service(deniedDisclosure).list(query));
    }

    private UUID fixture(String assignmentId, String worker, Instant checkIn, Instant checkOut, String status) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO work_schedule (worker_id,
                    id, assignment_id, starts_at, ends_at, time_zone, status, created_at, updated_at
                )
                VALUES (gen_random_uuid(),?, ?, ?, ?, 'Asia/Colombo', ?, now(), now())
                """, id, assignmentId, Timestamp.from(UNTIL.plusSeconds(1)), Timestamp.from(UNTIL.plusSeconds(3600)),
                status);
        jdbc.update("""
                INSERT INTO schedule_attendance (schedule_id, worker_identity, checked_in_at, checked_out_at)
                VALUES (?, ?, ?, ?)
                """, id, worker, Timestamp.from(checkIn), checkOut == null ? null : Timestamp.from(checkOut));
        return id;
    }

    private AttendanceHistoryService service(AttendanceHistoryAuthorization authorization) {
        return new AttendanceHistoryService(jdbc, authorization);
    }

    private AttendanceHistoryAuthorization allowed() {
        return new AttendanceHistoryAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedQuery(AttendanceHistoryQuery requested) {
                assertEquals(query, requested);
                return WORKER;
            }

            @Override
            public void requireAuthorizedDisclosure(
                    ScheduleVerifiedPrincipal principal, AttendanceHistoryQuery requested,
                    List<AttendanceHistoryEntry> entries
            ) {
                assertEquals(WORKER, principal);
                assertEquals(query, requested);
            }
        };
    }
}