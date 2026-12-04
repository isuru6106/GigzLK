package lk.gigzlk.dispute;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Internal persistence only.
 *
 * Authorization, assignment eligibility and durable idempotency must be
 * implemented before exposing these operations through HTTP.
 */
@Repository
@Profile("persistence")
public class DisputeCaseRepository {

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public DisputeCaseRepository(
            JdbcTemplate jdbc,
            PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public MutationResult openCase(
            String assignmentId,
            String actorAccountId,
            String reasonCode,
            String description,
            UUID correlationId) {

        requireText(assignmentId, "assignmentId");
        requireText(actorAccountId, "actorAccountId");
        requireText(reasonCode, "reasonCode");
        requireText(description, "description");
        Objects.requireNonNull(correlationId, "correlationId");

        if (description.codePointCount(0, description.length()) > 4000) {
            throw new IllegalArgumentException(
                "description exceeds the supported length"
            );
        }

        return Objects.requireNonNull(transactions.execute(transaction -> {
            UUID caseId = UUID.randomUUID();
            UUID eventId = UUID.randomUUID();

            OffsetDateTime occurredAt = jdbc.queryForObject("""
                INSERT INTO dispute.dispute_case (
                    id, assignment_id, opened_by_account_id, reason_code,
                    description, status, version, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, 'OPEN', 1,
                        CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                RETURNING created_at
                """,
                (result, rowNumber) ->
                    result.getObject("created_at", OffsetDateTime.class),
                caseId, assignmentId, actorAccountId, reasonCode, description
            );

            appendHistoryAndEvent(
                caseId,
                1L,
                actorAccountId,
                correlationId,
                eventId,
                Objects.requireNonNull(occurredAt),
                "OPEN_CASE",
                "DISPUTE_OPENED"
            );

            return new MutationResult(caseId, 1L, "OPEN", eventId);
        }));
    }

    public MutationResult startReview(
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            UUID correlationId) {

        Objects.requireNonNull(caseId, "caseId");
        Objects.requireNonNull(correlationId, "correlationId");
        requireText(actorAccountId, "actorAccountId");

        if (expectedVersion < 1 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException(
                "expectedVersion is outside the supported range"
            );
        }

        return Objects.requireNonNull(transactions.execute(transaction -> {
            List<OffsetDateTime> timestamps = jdbc.query("""
                UPDATE dispute.dispute_case
                SET status = 'UNDER_REVIEW',
                    version = version + 1,
                    updated_at = GREATEST(updated_at, CURRENT_TIMESTAMP)
                WHERE id = ?
                  AND version = ?
                  AND status = 'OPEN'
                RETURNING updated_at
                """,
                (result, rowNumber) ->
                    result.getObject("updated_at", OffsetDateTime.class),
                caseId, expectedVersion
            );

            if (timestamps.isEmpty()) {
                throw new CaseMutationConflictException();
            }

            UUID eventId = UUID.randomUUID();
            long nextVersion = expectedVersion + 1;

            appendHistoryAndEvent(
                caseId,
                nextVersion,
                actorAccountId,
                correlationId,
                eventId,
                timestamps.getFirst(),
                "START_REVIEW",
                "DISPUTE_REVIEW_STARTED"
            );

            return new MutationResult(
                caseId, nextVersion, "UNDER_REVIEW", eventId
            );
        }));
    }

    public MutationResult requestResponse(
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            String requestedAccountId,
            UUID correlationId) {

        Objects.requireNonNull(caseId, "caseId");
        Objects.requireNonNull(correlationId, "correlationId");
        requireText(actorAccountId, "actorAccountId");
        requireText(requestedAccountId, "requestedAccountId");

        if (expectedVersion < 1 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException(
                "expectedVersion is outside the supported range"
            );
        }

        return Objects.requireNonNull(transactions.execute(transaction -> {
            List<OffsetDateTime> timestamps = jdbc.query("""
                UPDATE dispute.dispute_case
                SET status = 'AWAITING_RESPONSE',
                    version = version + 1,
                    updated_at = GREATEST(updated_at, CURRENT_TIMESTAMP)
                WHERE id = ?
                  AND version = ?
                  AND status = 'UNDER_REVIEW'
                RETURNING updated_at
                """,
                (result, rowNumber) ->
                    result.getObject("updated_at", OffsetDateTime.class),
                caseId, expectedVersion
            );

            if (timestamps.isEmpty()) {
                throw new CaseMutationConflictException();
            }

            UUID eventId = UUID.randomUUID();
            long nextVersion = expectedVersion + 1;

            jdbc.update("""
                INSERT INTO dispute.dispute_response_request (
                    id, dispute_id, requested_account_id,
                    requested_by_account_id, status, requested_at
                )
                VALUES (?, ?, ?, ?, 'OPEN', ?)
                """,
                eventId, caseId, requestedAccountId, actorAccountId,
                timestamps.getFirst()
            );

            appendHistoryAndEvent(
                caseId,
                nextVersion,
                actorAccountId,
                correlationId,
                eventId,
                timestamps.getFirst(),
                "REQUEST_RESPONSE",
                "DISPUTE_RESPONSE_REQUESTED"
            );

            return new MutationResult(
                caseId, nextVersion, "AWAITING_RESPONSE", eventId
            );
        }));
    }

    public MutationResult lifecycle(
            DisputeLifecycleMutation command, String actorAccountId, UUID correlationId) {

        Objects.requireNonNull(command, "command");
        requireText(actorAccountId, "actorAccountId");
        Objects.requireNonNull(correlationId, "correlationId");
        return Objects.requireNonNull(transactions.execute(transaction -> {
            var states = jdbc.query("""
                SELECT status, version, opened_by_account_id
                FROM dispute.dispute_case WHERE id = ? FOR NO KEY UPDATE
                """, (row, number) -> new CaseState(
                    row.getString("status"), row.getLong("version"), row.getString("opened_by_account_id")
                ), command.caseId());
            if (states.isEmpty() || states.getFirst().version() != command.expectedVersion()) {
                throw new CaseMutationConflictException();
            }
            var state = states.getFirst();
            String nextStatus;
            String eventType;
            switch (command.operation()) {
                case RESPOND -> {
                    if (state.status().equals("AWAITING_RESPONSE")) {
                        if (command.responseRequestId() == null) {
                            throw new CaseMutationConflictException();
                        }
                        int answered = jdbc.update("""
                            UPDATE dispute.dispute_response_request
                            SET status = 'ANSWERED',
                                answered_at = GREATEST(requested_at, CURRENT_TIMESTAMP)
                            WHERE id = ? AND dispute_id = ? AND status = 'OPEN'
                              AND requested_account_id = ?
                            """, command.responseRequestId(), command.caseId(), actorAccountId);
                        if (answered != 1) {
                            throw new CaseMutationConflictException();
                        }
                        nextStatus = "UNDER_REVIEW";
                    }
                    else {
                        if ((!state.status().equals("OPEN") && !state.status().equals("UNDER_REVIEW"))
                                || command.responseRequestId() != null) {
                            throw new CaseMutationConflictException();
                        }
                        nextStatus = state.status();
                    }
                    eventType = "DISPUTE_RESPONSE_ADDED";
                }
                case RESOLVE -> {
                    if (!state.status().equals("UNDER_REVIEW")) {
                        throw new CaseMutationConflictException();
                    }
                    nextStatus = "RESOLVED";
                    eventType = "DISPUTE_RESOLVED";
                }
                case WITHDRAW -> {
                    if (!state.status().equals("OPEN") || !state.opener().equals(actorAccountId)) {
                        throw new CaseMutationConflictException();
                    }
                    nextStatus = "WITHDRAWN";
                    eventType = "DISPUTE_WITHDRAWN";
                }
                case CLOSE -> {
                    if (!state.status().equals("RESOLVED") && !state.status().equals("WITHDRAWN")) {
                        throw new CaseMutationConflictException();
                    }
                    nextStatus = "CLOSED";
                    eventType = "DISPUTE_CLOSED";
                }
                default -> throw new IllegalArgumentException("Unsupported lifecycle operation");
            }

            OffsetDateTime occurredAt = jdbc.queryForObject("""
                UPDATE dispute.dispute_case
                SET status = ?, version = version + 1,
                    updated_at = GREATEST(updated_at, CURRENT_TIMESTAMP)
                WHERE id = ? AND version = ?
                RETURNING updated_at
                """, (row, number) -> row.getObject("updated_at", OffsetDateTime.class),
                nextStatus, command.caseId(), command.expectedVersion());
            UUID eventId = UUID.randomUUID();
            long version = command.expectedVersion() + 1;
            if (command.operation() == DisputeAuthorization.Operation.RESPOND) {
                jdbc.update("""
                    INSERT INTO dispute.dispute_response
                        (id, dispute_id, response_request_id, author_account_id, text, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """, eventId, command.caseId(), command.responseRequestId(),
                    actorAccountId, command.text(), occurredAt);
            }
            if (command.operation() == DisputeAuthorization.Operation.RESOLVE) {
                jdbc.update("""
                    INSERT INTO dispute.dispute_decision
                        (id, dispute_id, case_version, event_id, decided_by_account_id,
                         outcome_code, rationale, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """, eventId, command.caseId(), version, eventId, actorAccountId,
                    command.outcomeCode(), command.text(), occurredAt);
            }
            String rationale = switch (command.operation()) {
                case WITHDRAW, CLOSE -> command.text();
                default -> null;
            };
            appendHistoryAndEvent(command.caseId(), version, actorAccountId, correlationId,
                eventId, occurredAt, command.operation().name(), eventType, rationale);
            return new MutationResult(command.caseId(), version, nextStatus, eventId);
        }));
    }

    private record CaseState(String status, long version, String opener) { }

    private void appendHistoryAndEvent(
            UUID caseId, long version, String actorAccountId, UUID correlationId,
            UUID eventId, OffsetDateTime occurredAt, String action, String eventType) {

        appendHistoryAndEvent(caseId, version, actorAccountId, correlationId, eventId,
            occurredAt, action, eventType, null);
    }

    private void appendHistoryAndEvent(
            UUID caseId,
            long version,
            String actorAccountId,
            UUID correlationId,
            UUID eventId,
            OffsetDateTime occurredAt,
            String action,
            String eventType,
            String rationale) {

        jdbc.update("""
            INSERT INTO dispute.dispute_history (
                id, dispute_id, case_version, action, actor_account_id,
                correlation_id, event_id, created_at, rationale
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            UUID.randomUUID(), caseId, version, action, actorAccountId,
            correlationId, eventId, occurredAt, rationale
        );

        jdbc.update("""
            INSERT INTO dispute.dispute_outbox (
                event_id, aggregate_id, aggregate_version, event_type,
                schema_version, correlation_id, occurred_at
            )
            VALUES (?, ?, ?, ?, 1, ?, ?)
            """,
            eventId, caseId, version, eventType, correlationId, occurredAt
        );
    }

    private static void requireText(String value, String field) {
        if (value == null || value.isBlank() || value.indexOf('\0') >= 0) {
            throw new IllegalArgumentException(
                field + " must contain valid nonblank text"
            );
        }
    }

    public record MutationResult(
            UUID caseId,
            long version,
            String status,
            UUID eventId) {
    }

    public static final class CaseMutationConflictException
            extends RuntimeException {

        public CaseMutationConflictException() {
            super("Case mutation prerequisites were not satisfied");
        }
    }
}
