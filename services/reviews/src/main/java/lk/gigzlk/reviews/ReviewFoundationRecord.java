package lk.gigzlk.reviews;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

/** Technical identity/version only; business review fields require policy agreement. */
@Entity
@Table(name = "review_foundation_record")
public class ReviewFoundationRecord {
    @Id
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Version
    @Column(nullable = false)
    private long version;

    protected ReviewFoundationRecord() {}

    public ReviewFoundationRecord(UUID id, Instant createdAt) {
        this.id = Objects.requireNonNull(id, "Record id required");
        this.createdAt = Objects.requireNonNull(createdAt, "Creation time required");
        if (createdAt.isBefore(Instant.parse("0001-01-01T00:00:00Z"))
                || !createdAt.isBefore(Instant.parse("+10000-01-01T00:00:00Z"))
                || createdAt.getNano() % 1000 != 0)
            throw new IllegalArgumentException("Creation time must have microsecond precision within years 1-9999");
    }

    public UUID id() { return id; }
    public Instant createdAt() { return createdAt; }
    public long version() { return version; }
}
