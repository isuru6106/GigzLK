package lk.gigzlk.dispute;

import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/**
 * Internal application boundary for minimal case-summary retrieval.
 *
 * No HTTP route, listing operation or live authorization adapter is added.
 * The default read-authorization adapter reports unavailable.
 *
 * Returns a database snapshot rather than a guarantee of latest state.
 * Authorization changes after the final check remain a live integration
 * concern requiring reviewed freshness and revocation semantics.
 */
@Service
@Profile("persistence")
public class DisputeCaseReadService {

    private final DisputeCaseReadAuthorization authorization;
    private final DisputeCaseSummaryRepository repository;

    public DisputeCaseReadService(
            DisputeCaseReadAuthorization authorization,
            DisputeCaseSummaryRepository repository) {

        this.authorization = Objects.requireNonNull(
            authorization, "authorization"
        );
        this.repository = Objects.requireNonNull(
            repository, "repository"
        );
    }

    public Optional<DisputeCaseSummary> findSummary(
            DisputeAuthorization.ProofReference proof,
            UUID caseId) {

        if (proof == null) {
            throw new DisputeAuthorization.DeniedException();
        }

        Objects.requireNonNull(caseId, "caseId");

        var caller = authorization.authorizeLookup(proof, caseId);

        if (caller == null) {
            throw new DisputeAuthorization.UnavailableException();
        }

        var outcome = Objects.requireNonNull(
            repository.findById(caseId),
            "case summary lookup outcome"
        );

        if (outcome.isPresent()
                && !caseId.equals(outcome.get().caseId())) {

            throw new IllegalStateException(
                "Case summary does not match the requested case"
            );
        }

        authorization.authorizeOutcome(
            proof, caseId, caller, outcome
        );

        return outcome;
    }
}