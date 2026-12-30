package lk.gigzlk.reviews;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.LockModeType;
import jakarta.persistence.OptimisticLockException;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class ReviewFoundationPersistenceTests {
    @Autowired private ReviewFoundationRepository repository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private EntityManagerFactory factory;

    @Test void flywayOwnsTheVersionedSchema() {
        assertEquals("4", jdbc.queryForObject("SELECT max(version::int)::text FROM flyway_schema_history WHERE success = true", String.class));
        assertNotNull(jdbc.queryForObject("SELECT to_regclass('review_foundation_record')::text", String.class));
        assertNotNull(jdbc.queryForObject("SELECT to_regclass('private_review_moderation')::text", String.class));
        assertNotNull(jdbc.queryForObject("SELECT to_regclass('review_sentiment_change')::text", String.class));
    }
    @Test void metadataRoundTripsWithoutInventedReviewFields() {
        var id = UUID.randomUUID(); var time = Instant.parse("2026-12-06T10:00:00.123456Z");
        repository.saveAndFlush(new ReviewFoundationRecord(id, time));
        var found = repository.findById(id).orElseThrow();
        assertEquals(time, found.createdAt()); assertEquals(0, found.version());
    }
    @Test void databaseEnforcesTechnicalIdentityAndVersionConstraints() {
        var id = UUID.randomUUID(); var time = Timestamp.from(Instant.parse("2026-12-06T10:00:00Z"));
        jdbc.update("INSERT INTO review_foundation_record(id,created_at) VALUES (?,?)", id, time);
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("INSERT INTO review_foundation_record(id,created_at) VALUES (?,?)", id, time));
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("INSERT INTO review_foundation_record(id,created_at,version) VALUES (?,?,?)", UUID.randomUUID(), time, -1));
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("INSERT INTO review_foundation_record(id,created_at) VALUES (?,NULL)", UUID.randomUUID()));
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("INSERT INTO review_foundation_record(id,created_at) VALUES (?,TIMESTAMPTZ 'infinity')", UUID.randomUUID()));
    }
    @Test void staleOptimisticVersionCannotCommit() {
        var id = UUID.randomUUID();
        repository.saveAndFlush(new ReviewFoundationRecord(id, Instant.parse("2026-12-06T10:00:00Z")));
        var first = factory.createEntityManager(); var second = factory.createEntityManager();
        try {
            first.getTransaction().begin(); second.getTransaction().begin();
            var a = first.find(ReviewFoundationRecord.class, id);
            var b = second.find(ReviewFoundationRecord.class, id);
            first.lock(a, LockModeType.OPTIMISTIC_FORCE_INCREMENT); first.getTransaction().commit();
            second.lock(b, LockModeType.OPTIMISTIC_FORCE_INCREMENT);
            var failure = assertThrows(RuntimeException.class, () -> second.getTransaction().commit());
            boolean versionConflict = false;
            for (Throwable cause = failure; cause != null; cause = cause.getCause())
                if (cause instanceof OptimisticLockException) versionConflict = true;
            assertTrue(versionConflict, "Expected an actual optimistic-version conflict");
            assertEquals(1, repository.findById(id).orElseThrow().version());
        } finally {
            if (first.getTransaction().isActive()) first.getTransaction().rollback();
            if (second.getTransaction().isActive()) second.getTransaction().rollback();
            first.close(); second.close();
        }
    }
}
