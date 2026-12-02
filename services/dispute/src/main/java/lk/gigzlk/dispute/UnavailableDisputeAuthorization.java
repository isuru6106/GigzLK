package lk.gigzlk.dispute;

import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Default adapter while reviewed live authorization interfaces are absent.
 *
 * This adapter never grants permission.
 * Test doubles must be created explicitly inside tests.
 */
@Component
@Profile("persistence")
public final class UnavailableDisputeAuthorization
        implements DisputeAuthorization {

    @Override
    public AuthorizedCaller authorizeAttempt(
            ProofReference proof,
            Operation operation,
            String targetId) {

        throw new UnavailableException();
    }

    @Override
    public void authorizeResult(
            ProofReference proof,
            Operation operation,
            String targetId,
            AuthorizedCaller caller,
            UUID resultCaseId) {

        throw new UnavailableException();
    }
}