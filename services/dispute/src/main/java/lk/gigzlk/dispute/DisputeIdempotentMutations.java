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
 * Internal mutation entry point with durable idempotency.
 *
 * Caller scope must be derived from trusted application context.
 * Authentication, authorization and reauthorization before replay
 * remain responsibilities of a future reviewed application boundary.
 *
 * Each invocation owns its transaction. Ambient transactions are rejected.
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

    public DisputeCaseRepository.MutationResult openCase(
            String callerScope,
            UUID idempotencyKey,
            String assignmentId,
            String actorAccountId,
            String reasonCode,
            String description,
            UUID correlationId) {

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
            () -> repository.openCase(
                assignmentId, actorAccountId, reasonCode,
                description, correlationId
            )
        );
    }

    public DisputeCaseRepository.MutationResult startReview(
            String callerScope,
            UUID idempotencyKey,
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            UUID correlationId) {

        Objects.requireNonNull(correlationId, "correlationId");

        String fingerprint = DisputeRequestFingerprint.startReview(
            caseId, expectedVersion, actorAccountId
        );

        return execute(
            callerScope,
            "START_REVIEW",
            idempotencyKey,
            caseId.toString(),
            fingerprint,
            () -> repository.startReview(
                caseId, expectedVersion, actorAccountId, correlationId
            )
        );
    }

    private DisputeCaseRepository.MutationResult execute(
            String callerScope,
            String operation,
            UUID idempotencyKey,
            String targetScope,
            String fingerprint,
            Supplier<DisputeCaseRepository.MutationResult> mutation) {

        requireCallerScope(callerScope);
        Objects.requireNonNull(idempotencyKey, "idempotencyKey");

        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException(
                "Idempotent mutation requires its own transaction boundary"
            );
        }

        return Objects.requireNonNull(transactions.execute(transaction -> {
            // Bound waiting for another request holding the same scoped lock.
            jdbc.execute("SET LOCAL lock_timeout = '5s'");

            // The database constructs an unambiguous representation.
            // A hash collision only serializes unrelated requests;
            // exact scoped-key equality is still checked below.
            jdbc.queryForObject("""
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
                callerScope, operation, idempotencyKey.toString()
            );

            List<SavedResult> saved = jdbc.query("""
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
                callerScope, operation, idempotencyKey
            );

            if (!saved.isEmpty()) {
                SavedResult original = saved.getFirst();

                if (original.fingerprintVersion() != 1
                        || !original.targetScope().equals(targetScope)
                        || !original.fingerprint().equals(fingerprint)) {
                    throw new IdempotencyConflictException();
                }

                return original.result();
            }

            // The repository joins this transaction through its existing
            // TransactionTemplate. It does not commit independently.
            DisputeCaseRepository.MutationResult result = mutation.get();

            jdbc.update("""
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