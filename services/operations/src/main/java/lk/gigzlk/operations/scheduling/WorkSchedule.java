package lk.gigzlk.operations.scheduling;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;
import java.time.ZoneId;
import java.util.Objects;
import java.util.UUID;

@Entity
@Table(name = "work_schedule")
public class WorkSchedule {

    public enum Status {
        SCHEDULED,
        CANCELLED,
        RELEASED
    }

    @Id
    private UUID id;

    @Column(name = "assignment_id", nullable = false, length = 200, updatable = false)
    private String assignmentId;

    @Column(name = "worker_id", updatable = false)
    private UUID workerId;

    public UUID getWorkerId() {
        return workerId;
    }

    public static WorkSchedule createBound(
            String assignment, Instant start, Instant end,
            String zone, Instant now, UUID worker
    ) {
        WorkSchedule result = create(assignment, start, end, zone, now);
        result.workerId = Objects.requireNonNull(worker, "Verified worker required");
        return result;
    }

    @Column(name = "starts_at", nullable = false)
    private Instant startsAt;

    @Column(name = "ends_at", nullable = false)
    private Instant endsAt;

    @Column(name = "time_zone", nullable = false, length = 100)
    private String timeZone;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Status status;

    @Version
    @Column(nullable = false)
    private Long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected WorkSchedule() {
        // Required by JPA.
    }

    private static WorkSchedule create(
            String assignmentId,
            Instant startsAt,
            Instant endsAt,
            String timeZone,
            Instant now
    ) {
        if (assignmentId == null
                || assignmentId.isBlank()
                || assignmentId.length() > 200
                || !assignmentId.equals(assignmentId.strip())) {
            throw new IllegalArgumentException("Invalid assignment reference");
        }

        Objects.requireNonNull(startsAt, "startsAt is required");
        Objects.requireNonNull(endsAt, "endsAt is required");
        Objects.requireNonNull(now, "now is required");

        if (!endsAt.isAfter(startsAt)) {
            throw new IllegalArgumentException("endsAt must be after startsAt");
        }

        if (timeZone == null
                || timeZone.length() > 100
                || !ZoneId.getAvailableZoneIds().contains(timeZone)) {
            throw new IllegalArgumentException("Invalid IANA time zone");
        }

        WorkSchedule schedule = new WorkSchedule();
        schedule.id = UUID.randomUUID();
        schedule.assignmentId = assignmentId;
        schedule.startsAt = startsAt;
        schedule.endsAt = endsAt;
        schedule.timeZone = timeZone;
        schedule.status = Status.SCHEDULED;
        schedule.createdAt = now;
        schedule.updatedAt = now;
        return schedule;
    }

    public void cancel(Instant now) {
    Objects.requireNonNull(now, "now is required");

    if (now.isBefore(updatedAt)) {
        throw new IllegalArgumentException(
                "Cancellation time must not precede the last update"
        );
    }

    if (status == Status.CANCELLED) {
        return;
    }

    status = Status.CANCELLED;
    updatedAt = now;
    }

    void reschedule(Instant startsAt, Instant endsAt, String timeZone, Instant now) {
        if (status != Status.SCHEDULED) {
            throw new IllegalStateException("Inactive schedules cannot be rescheduled");
        }
        if (this.startsAt.equals(startsAt)
                && this.endsAt.equals(endsAt)
                && this.timeZone.equals(timeZone)) {
            return;
        }

        this.startsAt = startsAt;
        this.endsAt = endsAt;
        this.timeZone = timeZone;
        if (now.isAfter(updatedAt)) {
            updatedAt = now;
        }
    }
    public UUID getId() {
        return id;
    }

    public String getAssignmentId() {
        return assignmentId;
    }

    public Instant getStartsAt() {
        return startsAt;
    }

    public Instant getEndsAt() {
        return endsAt;
    }

    public String getTimeZone() {
        return timeZone;
    }

    public Status getStatus() {
        return status;
    }

    public Long getVersion() {
        return version;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
