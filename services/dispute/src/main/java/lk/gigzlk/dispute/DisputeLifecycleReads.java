package lk.gigzlk.dispute;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Internal keyset pages. Cursors convey position, and grant no access. */
@Service
@Profile("persistence")
public class DisputeLifecycleReads {
    private final JdbcTemplate jdbc;
    private final DisputeLifecycleReadAuthorization authorization;

    public DisputeLifecycleReads(JdbcTemplate jdbc, DisputeLifecycleReadAuthorization authorization) {
        this.jdbc = Objects.requireNonNull(jdbc);
        this.authorization = Objects.requireNonNull(authorization);
    }

    public List<DisputeCaseSummary> list(
            DisputeAuthorization.ProofReference proof, String assignmentId,
            CaseCursor after, int limit) {

        requireProofAndLimit(proof, limit);
        if (assignmentId == null || assignmentId.isBlank() || assignmentId.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Invalid assignmentId");
        }
        var caller = requireCaller(authorization.authorizeList(proof, assignmentId));
        OffsetDateTime timestamp = after == null ? null : after.createdAt().atOffset(ZoneOffset.UTC);
        UUID id = after == null ? null : after.caseId();
        var page = List.copyOf(jdbc.query("""
            SELECT id, assignment_id, status, version, created_at, updated_at
            FROM dispute.dispute_case
            WHERE assignment_id = ?
              AND (CAST(? AS timestamptz) IS NULL OR (created_at, id) > (?, ?))
            ORDER BY created_at, id
            LIMIT ?
            """, (row, number) -> new DisputeCaseSummary(
                row.getObject("id", UUID.class), row.getString("assignment_id"),
                row.getString("status"), row.getLong("version"),
                row.getObject("created_at", OffsetDateTime.class).toInstant(),
                row.getObject("updated_at", OffsetDateTime.class).toInstant()
            ), assignmentId, timestamp, timestamp, id, limit));
        authorization.authorizeListResult(proof, assignmentId, caller, page);
        return page;
    }

    public List<HistoryEntry> history(
            DisputeAuthorization.ProofReference proof, UUID caseId,
            long afterVersion, int limit) {

        requireProofAndLimit(proof, limit);
        Objects.requireNonNull(caseId, "caseId");
        if (afterVersion < 0) {
            throw new IllegalArgumentException("Invalid history position");
        }
        var caller = requireCaller(authorization.authorizeHistory(proof, caseId));
        var page = List.copyOf(jdbc.query("""
            SELECT case_version, action, created_at
            FROM dispute.dispute_history
            WHERE dispute_id = ? AND case_version > ?
            ORDER BY case_version
            LIMIT ?
            """, (row, number) -> new HistoryEntry(
                row.getLong("case_version"), row.getString("action"),
                row.getObject("created_at", OffsetDateTime.class).toInstant()
            ), caseId, afterVersion, limit));
        authorization.authorizeHistoryResult(proof, caseId, caller, page);
        return page;
    }

    private static void requireProofAndLimit(DisputeAuthorization.ProofReference proof, int limit) {
        if (proof == null) {
            throw new DisputeAuthorization.DeniedException();
        }
        if (limit < 1 || limit > 100) {
            throw new IllegalArgumentException("Page limit must be between 1 and 100");
        }
    }

    private static DisputeAuthorization.AuthorizedCaller requireCaller(
            DisputeAuthorization.AuthorizedCaller caller) {
        if (caller == null) {
            throw new DisputeAuthorization.UnavailableException();
        }
        return caller;
    }

    public record CaseCursor(Instant createdAt, UUID caseId) {
        public CaseCursor {
            Objects.requireNonNull(createdAt, "createdAt");
            Objects.requireNonNull(caseId, "caseId");
        }
    }

    /** Minimal history excludes rationale, participant identities and private text. */
    public record HistoryEntry(long version, String action, Instant createdAt) { }
}
