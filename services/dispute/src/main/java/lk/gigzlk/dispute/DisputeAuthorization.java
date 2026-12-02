package lk.gigzlk.dispute;

import java.util.Objects;
import java.util.UUID;

/**
 * Internal authorization integration port.
 *
 * This is not an HTTP request model or a live authentication implementation.
 *
 * Implementations must independently validate calling-service authority,
 * delegated user identity, current session validity, resource permissions
 * and any required administrator/MFA context.
 *
 * A previous authorization or idempotency result grants no continuing access.
 */
public interface DisputeAuthorization {

    /**
     * Authorize an attempt before accessing mutation/idempotency persistence.
     *
     * OPEN_CASE targets an assignment.
     * START_REVIEW targets a dispute case.
     *
     * The implementation must resolve authoritative resource context rather
     * than trust resource ownership or roles supplied by the caller.
     *
     * For retries, distinguish current permission to access the original
     * operation/result from prerequisites for applying a new transition.
     * An already-completed transition must not automatically invalidate
     * an otherwise authorized identical retry.
     */
    AuthorizedCaller authorizeAttempt(
        ProofReference proof,
        Operation operation,
        String targetId
    );

    /**
     * Check current permission to disclose a committed result.
     *
     * This must cover the actual case returned by persistence, including
     * an original saved result. For OPEN_CASE, validate that the returned
     * case belongs to the authorized assignment.
     *
     * Implementations must revalidate required current authority and must
     * not treat AuthorizedCaller as a reusable authorization credential.
     *
     * A denial here does not undo an already committed mutation.
     * Recovery must preserve the original idempotency key.
     */
    void authorizeResult(
        ProofReference proof,
        Operation operation,
        String targetId,
        AuthorizedCaller caller,
        UUID resultCaseId
    );

    enum Operation {
        OPEN_CASE,
        START_REVIEW
    }

    /**
     * Opaque reference to proof held by a future trusted integration adapter.
     *
     * Constructing this object does not authenticate anyone.
     * Do not put raw tokens, credentials or user-provided identity claims here.
     * No HTTP binding or proof registry is implemented at this milestone.
     */
    final class ProofReference {

        private final UUID value;

        public ProofReference(UUID value) {
            this.value = Objects.requireNonNull(value, "value");
        }

        public UUID value() {
            return value;
        }

        @Override
        public String toString() {
            return "ProofReference[redacted]";
        }
    }

    /**
     * Identity binding derived by an authorization adapter.
     *
     * callerScope must follow a reviewed stable identity/namespace contract.
     * It must not be derived from an arbitrary request header, operation key
     * or unvalidated account identifier.
     *
     * These values identify the actor and idempotency namespace; they do not
     * establish continuing authorization or replace result disclosure checks.
     */
    final class AuthorizedCaller {

        private final String callerScope;
        private final String accountId;

        public AuthorizedCaller(String callerScope, String accountId) {
            this.callerScope = requireIdentifier(callerScope, "callerScope");
            this.accountId = requireIdentifier(accountId, "accountId");
        }

        public String callerScope() {
            return callerScope;
        }

        public String accountId() {
            return accountId;
        }

        @Override
        public String toString() {
            return "AuthorizedCaller[redacted]";
        }
    }

    /**
     * Known lack of permission.
     *
     * Future HTTP mapping must follow the reviewed concealment policy.
     */
    final class DeniedException extends RuntimeException {

        public DeniedException() {
            super("Dispute operation is not authorized");
        }
    }

    /**
     * Required authorization capability/context is unavailable.
     *
     * Do not translate this into permission, an empty result or a claim that
     * the resource does not exist.
     */
    final class UnavailableException extends RuntimeException {

        public UnavailableException() {
            super("Required Dispute authorization context is unavailable");
        }
    }

    private static String requireIdentifier(String value, String field) {
        if (value == null || value.isBlank() || value.indexOf('\0') >= 0) {
            throw new IllegalArgumentException(
                field + " must contain valid nonblank text"
            );
        }

        for (int index = 0; index < value.length(); index++) {
            char current = value.charAt(index);

            if (Character.isHighSurrogate(current)) {
                if (index + 1 >= value.length()
                        || !Character.isLowSurrogate(value.charAt(index + 1))) {
                    throw new IllegalArgumentException(
                        field + " contains invalid Unicode"
                    );
                }
                index++;
            }
            else if (Character.isLowSurrogate(current)) {
                throw new IllegalArgumentException(
                    field + " contains invalid Unicode"
                );
            }
        }

        // Preserve opaque identifiers exactly.
        return value;
    }
}