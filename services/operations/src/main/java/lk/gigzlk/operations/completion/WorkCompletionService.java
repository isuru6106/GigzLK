package lk.gigzlk.operations.completion;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.UUID;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class WorkCompletionService {
    private static final String FIELDS =
            "id, assignment_id, worker_identity, work_reference, submitted_at, publisher_identity, approved_at";

    private final JdbcTemplate jdbc;
    private final WorkCompletionAuthorization authorization;
    private final TransactionTemplate transaction;

    public WorkCompletionService(
            JdbcTemplate jdbc, WorkCompletionAuthorization authorization, PlatformTransactionManager manager
    ) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        transaction = new TransactionTemplate(manager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout(30);
    }

    public WorkSubmission submit(String assignmentId, String workReference) {
        requireReference(assignmentId, "assignmentId");
        requireReference(workReference, "workReference");
        var worker = requirePrincipal(authorization.requireSubmissionAuthority(assignmentId, workReference));
        return Objects.requireNonNull(transaction.execute(status -> {
            String lockKey = "work-submission:" + assignmentId.length() + ":" + assignmentId
                    + ":" + worker.accountIdentity();
            jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 0))", rows -> { }, lockKey);
            requireSamePrincipal(worker, authorization.requireSubmissionAuthority(assignmentId, workReference));

            var existing = jdbc.query("SELECT " + FIELDS
                            + " FROM work_submission WHERE assignment_id = ? AND worker_identity = ?",
                    (row, number) -> readSubmission(row), assignmentId, worker.accountIdentity());
            if (!existing.isEmpty()) {
                var submission = existing.getFirst();
                if (!submission.workReference().equals(workReference)) {
                    throw new IllegalStateException("This worker already submitted different work for the assignment");
                }
                return submission;
            }

            return jdbc.queryForObject("""
                    INSERT INTO work_submission (id, assignment_id, worker_identity, work_reference, submitted_at)
                    VALUES (?, ?, ?, ?, clock_timestamp())
                    RETURNING
                    """ + FIELDS, (row, number) -> readSubmission(row),
                    UUID.randomUUID(), assignmentId, worker.accountIdentity(), workReference);
        }));
    }

    public WorkSubmission approve(UUID submissionId) {
        Objects.requireNonNull(submissionId, "submissionId is required");
        var publisher = requirePrincipal(authorization.requireApprovalAttempt(submissionId));
        return Objects.requireNonNull(transaction.execute(status -> {
            var matches = jdbc.query("SELECT " + FIELDS + " FROM work_submission WHERE id = ? FOR UPDATE",
                    (row, number) -> readSubmission(row), submissionId);
            requireSamePrincipal(publisher, authorization.requireApprovalAttempt(submissionId));
            if (matches.isEmpty()) {
                throw new AccessDeniedException("Work submission is unavailable");
            }
            var submission = matches.getFirst();
            if (publisher.accountIdentity().equals(submission.workerIdentity())) {
                throw new AccessDeniedException("A worker cannot approve their own submission");
            }
            authorization.requirePublisherApproval(publisher, submission);
            if (submission.approvedAt() != null) {
                if (!publisher.accountIdentity().equals(submission.publisherIdentity())) {
                    throw new IllegalStateException("Work was already approved by another publisher");
                }
                return submission;
            }

            return jdbc.queryForObject("""
                    UPDATE work_submission
                    SET publisher_identity = ?, approved_at = GREATEST(clock_timestamp(), submitted_at)
                    WHERE id = ?
                    RETURNING
                    """ + FIELDS, (row, number) -> readSubmission(row), publisher.accountIdentity(), submissionId);
        }));
    }

    private static WorkSubmission readSubmission(ResultSet row) throws SQLException {
        var approvedAt = row.getObject("approved_at", OffsetDateTime.class);
        return new WorkSubmission(row.getObject("id", UUID.class), row.getString("assignment_id"),
                row.getString("worker_identity"), row.getString("work_reference"),
                row.getObject("submitted_at", OffsetDateTime.class).toInstant(), row.getString("publisher_identity"),
                approvedAt == null ? null : approvedAt.toInstant());
    }

    private static ScheduleVerifiedPrincipal requirePrincipal(ScheduleVerifiedPrincipal principal) {
        if (principal == null) {
            throw new AccessDeniedException("Work completion principal is unavailable");
        }
        return principal;
    }

    private static void requireSamePrincipal(ScheduleVerifiedPrincipal expected, ScheduleVerifiedPrincipal actual) {
        if (!expected.equals(actual)) {
            throw new AccessDeniedException("Work completion principal changed during the operation");
        }
    }

    private static void requireReference(String value, String field) {
        if (value == null || value.isBlank() || value.length() > 200 || !value.equals(value.strip())
                || value.codePoints().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("Invalid " + field);
        }
    }
}