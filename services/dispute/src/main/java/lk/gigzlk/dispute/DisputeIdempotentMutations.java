package lk.gigzlk.dispute;

import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;

import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Internal persistence coordinator with durable idempotency.
 *
 * Each invocation owns its transaction. Ambient transactions are rejected.
 *
 * Callback overloads allow the application boundary to check new-mutation
 * authorization after the scoped lock and saved-result lookup.
 *
 * New start-review mutations also acquire the case-row lock before
 * invoking the authorization callback.
 *
 * This component does not authenticate callers. The overloads without
 * callbacks remain internal persistence primitives for existing callers
 * and tests. They must not be exposed through HTTP.
 */
@Service
@Profile("persistence")
public class DisputeIdempotentMutations {

    private final JdbcTemplate jdbc;
    private final DisputeCaseRepository repository;
    private final TransactionTemplate transactions;

    public DisputeIdempotentMutations(
            JdbcTemplate jdbc,
            DisputeCaseRepository repository,
            PlatformTransactionManager transactionManager) {

        this.jdbc = jdbc;
        this.repository = repository;

        this.transactions = new TransactionTemplate(transactionManager);
        this.transactions.setIsolationLevel(
            TransactionDefinition.ISOLATION_READ_COMMITTED
        );
        this.transactions.setTimeout(15);
    }

    /**
     * Internal persistence-only overload. Does not enforce authorization.
     */
    public DisputeCaseRepository.MutationResult openCase(
            String callerScope,
            UUID idempotencyKey,
            String assignmentId,
            String actorAccountId,
            String reasonCode,
            String description,
            UUID correlationId) {

        return openCase(
            callerScope,
            idempotencyKey,
            assignmentId,
            actorAccountId,
            reasonCode,
            description,
            correlationId,
            () -> { }
        );
    }

    public DisputeCaseRepository.MutationResult openCase(
            String callerScope,
            UUID idempotencyKey,
            String assignmentId,
            String actorAccountId,
            String reasonCode,
            String description,
            UUID correlationId,
            Runnable authorizeNewMutation) {

        Objects.requireNonNull(correlationId, "correlationId");

        String fingerprint = DisputeRequestFingerprint.openCase(
            assignmentId, actorAccountId, reasonCode, description
        );

        return execute(
            callerScope,
            "OPEN_CASE",
            idempotencyKey,
            assignmentId,
            fingerprint,
            authorizeNewMutation,
            () -> repository.openCase(
                assignmentId,
                actorAccountId,
                reasonCode,
                description,
                correlationId
            )
        );
    }

    /**
     * Internal persistence-only overload. Does not enforce authorization.
     */
    public DisputeCaseRepository.MutationResult startReview(
            String callerScope,
            UUID idempotencyKey,
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            UUID correlationId) {

        return startReview(
            callerScope,
            idempotencyKey,
            caseId,
            expectedVersion,
            actorAccountId,
            correlationId,
            () -> { }
        );
    }

    public DisputeCaseRepository.MutationResult startReview(
            String callerScope,
            UUID idempotencyKey,
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            UUID correlationId,
            Runnable authorizeNewMutation) {

        Objects.requireNonNull(correlationId, "correlationId");
        Objects.requireNonNull(
            authorizeNewMutation,
            "authorizeNewMutation"
        );

        String fingerprint = DisputeRequestFingerprint.startReview(
            caseId, expectedVersion, actorAccountId
        );

        return execute(
            callerScope,
            "START_REVIEW",
            idempotencyKey,
            caseId.toString(),
            fingerprint,
            () -> {
                // Runs only when no saved result exists.
                //
                // Acquire the case-row lock before checking current
                // mutation authority. The transaction retains the lock
                // through the mutation and commit or rollback.
                //
                // Do not filter by version/status here. The repository
                // remains responsible for transition prerequisites.
                jdbc.query(
                    """
                    SELECT id
                    FROM dispute.dispute_case
                    WHERE id = ?
                    FOR NO KEY UPDATE
                    """,
                    (row, number) ->
                        row.getObject("id", UUID.class),
                    caseId
                );

                // Revalidate after any case-row lock wait.
                // Missing cases still require authorization before the
                // repository reports a mutation conflict.
                authorizeNewMutation.run();
            },
            () -> repository.startReview(
                caseId,
                expectedVersion,
                actorAccountId,
                correlationId
            )
        );
    }

    public DisputeCaseRepository.MutationResult requestResponse(
            String callerScope,
            UUID idempotencyKey,
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            String requestedAccountId,
            UUID correlationId,
            Runnable authorizeNewMutation) {

        Objects.requireNonNull(correlationId, "correlationId");
        Objects.requireNonNull(
            authorizeNewMutation,
            "authorizeNewMutation"
        );

        String fingerprint = DisputeRequestFingerprint.requestResponse(
            caseId, expectedVersion, actorAccountId, requestedAccountId
        );

        return execute(
            callerScope,
            "REQUEST_RESPONSE",
            idempotencyKey,
            caseId.toString(),
            fingerprint,
            () -> {
                // Runs only when no saved result exists.
                //
                // Acquire the case-row lock before checking current
                // mutation authority. The transaction retains the lock
                // through the mutation and commit or rollback.
                //
                // Do not filter by version/status here. The repository
                // remains responsible for transition prerequisites.
                jdbc.query(
                    """
                    SELECT id
                    FROM dispute.dispute_case
                    WHERE id = ?
                    FOR NO KEY UPDATE
                    """,
                    (row, number) ->
                        row.getObject("id", UUID.class),
                    caseId
                );

                // Revalidate after any case-row lock wait.
                // Missing cases still require authorization before the
                // repository reports a mutation conflict.
                authorizeNewMutation.run();
            },
            () -> repository.requestResponse(
                caseId,
                expectedVersion,
                actorAccountId,
                requestedAccountId,
                correlationId
            )
        );
    }

    public DisputeCaseRepository.MutationResult lifecycle(
            String callerScope, UUID key, DisputeLifecycleMutation command,
            String actorAccountId, UUID correlationId, Runnable authorizeNewMutation) {

        Objects.requireNonNull(correlationId, "correlationId");
        Objects.requireNonNull(authorizeNewMutation, "authorizeNewMutation");
        String fingerprint = DisputeRequestFingerprint.lifecycle(command, actorAccountId);
        return execute(callerScope, command.operation().name(), key,
            command.caseId().toString(), fingerprint,
            () -> {
                jdbc.query("""
                    SELECT id FROM dispute.dispute_case WHERE id = ? FOR NO KEY UPDATE
                    """, (row, number) -> row.getObject("id", UUID.class), command.caseId());
                authorizeNewMutation.run();
            },
            () -> repository.lifecycle(command, actorAccountId, correlationId));
    }

    private DisputeCaseRepository.MutationResult execute(
            String callerScope,
            String operation,
            UUID idempotencyKey,
            String targetScope,
            String fingerprint,
            Runnable authorizeNewMutation,
            Supplier<DisputeCaseRepository.MutationResult> mutation) {

        requireCallerScope(callerScope);
        Objects.requireNonNull(idempotencyKey, "idempotencyKey");
        Objects.requireNonNull(
            authorizeNewMutation,
            "authorizeNewMutation"
        );

        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException(
                "Idempotent mutation requires its own transaction boundary"
            );
        }

        return Objects.requireNonNull(transactions.execute(transaction -> {
            jdbc.execute("SET LOCAL lock_timeout = '5s'");

            // A hash collision only serializes unrelated requests.
            // The exact scoped-key lookup below remains authoritative.
            jdbc.queryForObject(
                """
                SELECT pg_advisory_xact_lock(
                    hashtextextended(
                        json_build_array(
                            CAST(? AS text),
                            CAST(? AS text),
                            CAST(? AS text)
                        )::text,
                        0
                    )
                )
                """,
                (result, rowNumber) -> Boolean.TRUE,
                callerScope,
                operation,
                idempotencyKey.toString()
            );

            List<SavedResult> saved = jdbc.query(
                """
                SELECT target_scope,
                       fingerprint_version,
                       request_fingerprint,
                       result_case_id,
                       result_case_version,
                       result_status,
                       result_event_id
                FROM dispute.dispute_idempotency
                WHERE caller_scope = ?
                  AND operation = ?
                  AND idempotency_key = ?
                """,
                (result, rowNumber) -> new SavedResult(
                    result.getString("target_scope"),
                    result.getInt("fingerprint_version"),
                    result.getString("request_fingerprint"),
                    new DisputeCaseRepository.MutationResult(
                        result.getObject("result_case_id", UUID.class),
                        result.getLong("result_case_version"),
                        result.getString("result_status"),
                        result.getObject("result_event_id", UUID.class)
                    )
                ),
                callerScope,
                operation,
                idempotencyKey
            );

            if (!saved.isEmpty()) {
                SavedResult original = saved.getFirst();

                if (original.fingerprintVersion() != 1
                        || !original.targetScope().equals(targetScope)
                        || !original.fingerprint().equals(fingerprint)) {

                    throw new IdempotencyConflictException();
                }

                // No new mutation is applied.
                // Current attempt and result-disclosure authorization
                // remain the application boundary's responsibility.
                return original.result();
            }

            // Run only for a new mutation.
            // For start-review, this callback first locks the case row.
            // Any exception prevents mutation and saved-result creation.
            authorizeNewMutation.run();

            // The repository joins this transaction; it does not commit
            // independently.
            DisputeCaseRepository.MutationResult result = mutation.get();

            jdbc.update(
                """
                INSERT INTO dispute.dispute_idempotency (
                    id,
                    caller_scope,
                    operation,
                    idempotency_key,
                    target_scope,
                    fingerprint_version,
                    request_fingerprint,
                    result_case_id,
                    result_case_version,
                    result_status,
                    result_event_id
                )
                VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
                """,
                UUID.randomUUID(),
                callerScope,
                operation,
                idempotencyKey,
                targetScope,
                fingerprint,
                result.caseId(),
                result.version(),
                result.status(),
                result.eventId()
            );

            return result;
        }));
    }

    private static void requireCallerScope(String callerScope) {
        if (callerScope == null
                || callerScope.isBlank()
                || callerScope.indexOf('\0') >= 0) {

            throw new IllegalArgumentException(
                "callerScope must contain valid nonblank text"
            );
        }

        for (int index = 0; index < callerScope.length(); index++) {
            char current = callerScope.charAt(index);

            if (Character.isHighSurrogate(current)) {
                if (index + 1 >= callerScope.length()
                        || !Character.isLowSurrogate(
                            callerScope.charAt(index + 1))) {

                    throw new IllegalArgumentException(
                        "callerScope contains invalid Unicode"
                    );
                }

                index++;
            }
            else if (Character.isLowSurrogate(current)) {
                throw new IllegalArgumentException(
                    "callerScope contains invalid Unicode"
                );
            }
        }
    }

    private record SavedResult(
            String targetScope,
            int fingerprintVersion,
            String fingerprint,
            DisputeCaseRepository.MutationResult result) {
    }

    public static final class IdempotencyConflictException
            extends RuntimeException {

        public IdempotencyConflictException() {
            super("Idempotency key is bound to a different request");
        }
    }
}