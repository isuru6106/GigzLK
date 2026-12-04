package lk.gigzlk.dispute;

import java.util.Objects;
import java.util.UUID;

/**
 * Internal authorization integration port.
 *
 * No HTTP request binding or live authentication implementation is provided.
 *
 * Adapters must independently validate calling-service authority,
 * delegated user identity, current session validity, resource permissions
 * and required administrator/MFA context.
 *
 * Previous authorization and operation keys grant no continuing access.
 */
public interface DisputeAuthorization {

    /**
     * Authorize access to the operation and target before persistence access.
     *
     * OPEN_CASE targets an assignment.
     * START_REVIEW targets a dispute case.
     *
     * Resolve authoritative context rather than trusting caller-supplied
     * ownership, identity or role claims.
     *
     * This check must permit recovery of an authorized committed result
     * without requiring the original pre-transition lifecycle state.
     * It does not authorize applying a new mutation.
     */
    AuthorizedCaller authorizeAttempt(
        ProofReference proof,
        Operation operation,
        String targetId
    );

    /**
     * Authorize applying a new mutation.
     *
     * The persistence coordinator must invoke this after acquiring the
     * scoped idempotency lock and determining that no saved result exists,
     * immediately before invoking the mutation.
     *
     * Revalidate current identity/session, service authority, resource
     * permissions and current creation/transition prerequisites.
     * Bind the revalidated identity to the supplied caller.
     *
     * Throw on denial, missing context or required dependency failure.
     * Do not write business records or perform external side effects here.
     *
     * This check runs inside the local database transaction. Future adapters
     * require bounded execution and reviewed timeout/failure semantics.
     * It does not atomically fence external authorization changes.
     *
     * The default implementation deliberately reports unavailable.
     */
    default void authorizeNewMutation(
            ProofReference proof,
            Operation operation,
            String targetId,
            AuthorizedCaller caller) {

        throw new UnavailableException();
    }

    /**
     * Check current permission to disclose a committed result.
     *
     * Cover the actual returned case, including an original saved result.
     * For OPEN_CASE, bind that case to the authorized assignment.
     *
     * Revalidate required current authority and bind it to the caller.
     * AuthorizedCaller is not a reusable authorization credential.
     *
     * This check occurs after persistence commits. Denial does not undo
     * a committed mutation. Recovery preserves the original operation key.
     */
    void authorizeResult(
        ProofReference proof,
        Operation operation,
        String targetId,
        AuthorizedCaller caller,
        UUID resultCaseId
    );

    /**
     * Validate that the requested account is an eligible recipient for this case.
     * Runs inside the mutation transaction after the case-row lock.
     */
    default void authorizeResponseRecipient(
            ProofReference proof,
            UUID caseId,
            AuthorizedCaller caller,
            String requestedAccountId) {

        throw new UnavailableException();
    }

    enum Operation {
        OPEN_CASE,
        START_REVIEW,
        REQUEST_RESPONSE,
        RESPOND,
        RESOLVE,
        WITHDRAW,
        CLOSE
    }

    /**
     * Opaque reference for a future trusted proof adapter.
     *
     * Constructing this object does not authenticate anyone.
     * Do not store raw tokens, credentials or user-provided identity claims.
     * No proof registry or HTTP binding is implemented.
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
     * Adapter-derived identity and stable idempotency namespace.
     *
     * The live namespace and canonical encoding require review.
     * Arbitrary request headers, operation keys, assertion IDs and token
     * values cannot establish a trusted caller scope.
     *
     * These values do not establish continuing authorization.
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
     * Future HTTP mapping must follow the reviewed concealment policy.
     */
    final class DeniedException extends RuntimeException {

        public DeniedException() {
            super("Dispute operation is not authorized");
        }
    }

    /**
     * Required authorization capability or context is unavailable.
     * Never translate this into permission or an empty successful result.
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

        return value;
    }
}