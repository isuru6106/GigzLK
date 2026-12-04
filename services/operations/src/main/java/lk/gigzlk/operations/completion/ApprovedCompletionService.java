package lk.gigzlk.operations.completion;

import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

@Service
public class ApprovedCompletionService {
    private final JdbcTemplate jdbc;
    private final ApprovedCompletionAuthorization authorization;

    public ApprovedCompletionService(JdbcTemplate jdbc, ApprovedCompletionAuthorization authorization) {
        this.jdbc = jdbc;
        this.authorization = authorization;
    }

    public Optional<ApprovedCompletion> findApproved(ApprovedCompletionQuery query) {
        Objects.requireNonNull(query, "query is required");
        ScheduleVerifiedPrincipal principal = authorization.requireAuthorizedLookup(query);
        if (principal == null) {
            throw new AccessDeniedException("Completion lookup principal is unavailable");
        }

        Optional<ApprovedCompletion> result = jdbc.query(
                """
                SELECT id, approved_at
                FROM work_submission
                WHERE id = ? AND assignment_id = ? AND worker_identity = ?
                  AND publisher_identity = ? AND approved_at IS NOT NULL
                """,
                (row, number) -> new ApprovedCompletion(row.getObject("id", UUID.class),
                        row.getObject("approved_at", OffsetDateTime.class).toInstant()),
                query.submissionId(), query.assignmentId(), query.workerIdentity(), query.publisherIdentity()
        ).stream().findFirst();

        if (!principal.equals(authorization.requireAuthorizedLookup(query))) {
            throw new AccessDeniedException("Completion lookup principal changed during the operation");
        }
        authorization.requireAuthorizedDisclosure(principal, query, result);
        return result;
    }
}