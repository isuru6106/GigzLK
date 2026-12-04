package lk.gigzlk.dispute;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class DisputeResponseRequestTest {

    @Test
    void authorizesRecipientBeforeMutationAndRechecksResultDisclosure() {
        var authorization = mock(DisputeAuthorization.class);
        var mutations = mock(DisputeIdempotentMutations.class);
        var service = new DisputeCaseApplicationService(authorization, mutations);
        var proof = new DisputeAuthorization.ProofReference(UUID.randomUUID());
        var caller = new DisputeAuthorization.AuthorizedCaller("scope", "admin");
        UUID caseId = UUID.randomUUID();
        UUID key = UUID.randomUUID();
        UUID correlation = UUID.randomUUID();
        var result = new DisputeCaseRepository.MutationResult(
            caseId, 3, "AWAITING_RESPONSE", UUID.randomUUID()
        );
        when(authorization.authorizeAttempt(
            proof, DisputeAuthorization.Operation.REQUEST_RESPONSE, caseId.toString()
        )).thenReturn(caller);
        when(mutations.requestResponse(
            eq("scope"), eq(key), eq(caseId), eq(2L), eq("admin"),
            eq("recipient"), eq(correlation), any(Runnable.class)
        )).thenAnswer(invocation -> {
            invocation.getArgument(7, Runnable.class).run();
            return result;
        });

        assertEquals(result, service.requestResponse(
            proof, key, caseId, 2, "recipient", correlation
        ));
        var order = inOrder(authorization);
        order.verify(authorization).authorizeAttempt(
            proof, DisputeAuthorization.Operation.REQUEST_RESPONSE, caseId.toString()
        );
        order.verify(authorization).authorizeNewMutation(
            proof, DisputeAuthorization.Operation.REQUEST_RESPONSE, caseId.toString(), caller
        );
        order.verify(authorization).authorizeResponseRecipient(
            proof, caseId, caller, "recipient"
        );
        order.verify(authorization).authorizeResult(
            proof, DisputeAuthorization.Operation.REQUEST_RESPONSE,
            caseId.toString(), caller, caseId
        );
    }

    @Test
    void defaultRecipientAuthorizationIsUnavailable() {
        var authorization = mock(DisputeAuthorization.class, CALLS_REAL_METHODS);
        assertThrows(DisputeAuthorization.UnavailableException.class,
            () -> authorization.authorizeResponseRecipient(
                new DisputeAuthorization.ProofReference(UUID.randomUUID()),
                UUID.randomUUID(),
                new DisputeAuthorization.AuthorizedCaller("scope", "admin"),
                "recipient"
            ));
    }

    @Test
    void fingerprintBindsRecipientVersionAndActor() {
        UUID caseId = UUID.randomUUID();
        String original = DisputeRequestFingerprint.requestResponse(caseId, 2, "admin", "recipient");
        assertNotEquals(original, DisputeRequestFingerprint.requestResponse(caseId, 2, "admin", "other"));
        assertNotEquals(original, DisputeRequestFingerprint.requestResponse(caseId, 3, "admin", "recipient"));
        assertNotEquals(original, DisputeRequestFingerprint.requestResponse(caseId, 2, "other", "recipient"));
        assertThrows(IllegalArgumentException.class,
            () -> DisputeRequestFingerprint.requestResponse(caseId, 2, "admin", " "));
    }

    @Test
    void summarySupportsAwaitingResponse() {
        var now = Instant.now();
        var summary = new DisputeCaseSummary(
            UUID.randomUUID(), "assignment", "AWAITING_RESPONSE", 3, now, now
        );
        assertEquals("AWAITING_RESPONSE", summary.status());
    }
}
