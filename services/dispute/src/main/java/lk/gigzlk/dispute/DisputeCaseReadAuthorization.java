package lk.gigzlk.dispute;

import java.util.Optional;
import java.util.UUID;

/**
 * Internal authorization port for the minimal case-summary projection.
 *
 * No live identity, session, membership or Admin adapter is implemented.
 * Proof references and AuthorizedCaller are internal integration types,
 * not HTTP credentials or evidence of authorization by themselves.
 */
public interface DisputeCaseReadAuthorization {

    /**
     * Authorize access to this exact case-summary lookup before querying.
     *
     * Validate calling-service authority, delegated identity/current session
     * and explicit resource permission using reviewed authoritative context.
     *
     * An arbitrary case ID, account ID or Admin role grants no authority.
     * Missing or unavailable required context must prevent lookup.
     */
    DisputeAuthorization.AuthorizedCaller authorizeLookup(
        DisputeAuthorization.ProofReference proof,
        UUID requestedCaseId
    );

    /**
     * Recheck current authority before returning the lookup outcome.
     *
     * For a present summary, authorize the exact snapshot and every field
     * it contains, including its assignment binding and case version.
     *
     * For an empty result, authorize disclosure of that outcome under the
     * reviewed missing-versus-inaccessible policy.
     *
     * Revalidate that current identity matches the supplied caller binding.
     * A previous successful check grants no continuing access.
     *
     * Throw on denial or required dependency failure.
     * This method does not finalize an HTTP status or concealment policy.
     */
    void authorizeOutcome(
        DisputeAuthorization.ProofReference proof,
        UUID requestedCaseId,
        DisputeAuthorization.AuthorizedCaller caller,
        Optional<DisputeCaseSummary> outcome
    );
}