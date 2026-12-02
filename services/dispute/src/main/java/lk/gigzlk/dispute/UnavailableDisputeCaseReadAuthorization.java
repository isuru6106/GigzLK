package lk.gigzlk.dispute;

import java.util.Optional;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Default adapter until reviewed live read-authorization interfaces exist.
 *
 * Never grants lookup or disclosure permission.
 * Accepting test doubles must remain isolated inside tests.
 */
@Component
@Profile("persistence")
public final class UnavailableDisputeCaseReadAuthorization
        implements DisputeCaseReadAuthorization {

    @Override
    public DisputeAuthorization.AuthorizedCaller authorizeLookup(
            DisputeAuthorization.ProofReference proof,
            UUID requestedCaseId) {

        throw new DisputeAuthorization.UnavailableException();
    }

    @Override
    public void authorizeOutcome(
            DisputeAuthorization.ProofReference proof,
            UUID requestedCaseId,
            DisputeAuthorization.AuthorizedCaller caller,
            Optional<DisputeCaseSummary> outcome) {

        throw new DisputeAuthorization.UnavailableException();
    }
}