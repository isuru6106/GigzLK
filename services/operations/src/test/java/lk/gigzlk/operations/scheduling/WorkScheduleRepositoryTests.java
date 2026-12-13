package lk.gigzlk.operations.scheduling;

import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

import org.springframework.orm.ObjectOptimisticLockingFailureException;
@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class WorkScheduleRepositoryTests {

    @Autowired
    private WorkScheduleRepository repository;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void storesAndRetrievesSchedule() {
        Instant now = Instant.parse("2026-12-01T09:00:00Z");
        Instant start = Instant.parse("2026-12-02T03:30:00Z");
        Instant end = Instant.parse("2026-12-02T11:30:00Z");

        WorkSchedule schedule = lk.gigzlk.operations.scheduling.SyntheticSchedules.create(
                "synthetic-assignment-001",
                start,
                end,
                "Asia/Colombo",
                now
        );

        repository.saveAndFlush(schedule);
        entityManager.clear();

        WorkSchedule stored = repository.findById(schedule.getId())
                .orElseThrow();

        assertAll(
                () -> assertEquals(schedule.getId(), stored.getId()),
                () -> assertEquals(
                        "synthetic-assignment-001",
                        stored.getAssignmentId()
                ),
                () -> assertEquals(start, stored.getStartsAt()),
                () -> assertEquals(end, stored.getEndsAt()),
                () -> assertEquals("Asia/Colombo", stored.getTimeZone()),
                () -> assertEquals(
                        WorkSchedule.Status.SCHEDULED,
                        stored.getStatus()
                ),
                () -> assertEquals(Long.valueOf(0), stored.getVersion()),
                () -> assertEquals(now, stored.getCreatedAt()),
                () -> assertEquals(now, stored.getUpdatedAt())
        );
    }
    @Test
        void rejectsAnUpdateFromAStaleCopy() {
        Instant now = Instant.parse("2026-12-01T09:00:00Z");

        WorkSchedule original = lk.gigzlk.operations.scheduling.SyntheticSchedules.create(
                "synthetic-concurrent-assignment",
                Instant.parse("2026-12-02T03:30:00Z"),
                Instant.parse("2026-12-02T11:30:00Z"),
                "Asia/Colombo",
                now
        );

        repository.saveAndFlush(original);
        UUID id = original.getId();
        entityManager.clear();

        WorkSchedule firstCopy = repository.findById(id).orElseThrow();
        entityManager.clear();

        WorkSchedule staleCopy = repository.findById(id).orElseThrow();
        entityManager.clear();

        firstCopy.cancel(now.plusSeconds(60));
        WorkSchedule saved = repository.saveAndFlush(firstCopy);

        assertEquals(Long.valueOf(1), saved.getVersion());
        entityManager.clear();

        staleCopy.cancel(now.plusSeconds(120));

        assertThrows(
                ObjectOptimisticLockingFailureException.class,
                () -> repository.saveAndFlush(staleCopy)
        );
    }
    @Test
    void databaseRejectsAnEndBeforeTheStart() {
        Instant now = Instant.parse("2026-12-01T09:00:00Z");

        DataIntegrityViolationException exception = assertThrows(
                DataIntegrityViolationException.class,
                () -> jdbcTemplate.update("""
                        INSERT INTO work_schedule (worker_id,
                            id, assignment_id, starts_at, ends_at,
                            time_zone, status, version, created_at, updated_at
                        )
                        VALUES (gen_random_uuid(),?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        UUID.randomUUID(),
                        "synthetic-invalid-interval",
                        Timestamp.from(
                                Instant.parse("2026-12-02T11:30:00Z")
                        ),
                        Timestamp.from(
                                Instant.parse("2026-12-02T03:30:00Z")
                        ),
                        "Asia/Colombo",
                        "SCHEDULED",
                        0L,
                        Timestamp.from(now),
                        Timestamp.from(now)
                )
        );

        assertTrue(
                exception.getMostSpecificCause().getMessage()
                        .contains("work_schedule_interval_valid")
        );
    }
}