package lk.gigzlk.dispute;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class DisputeLifecycleTest {
    @Test
    void validatesBoundedPayloadsAndOperationSpecificFields() {
        UUID caseId = UUID.randomUUID();
        assertThrows(IllegalArgumentException.class, () -> new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.CLOSE, caseId, 1, null, "x".repeat(2001), null));
        assertThrows(IllegalArgumentException.class, () -> new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.RESPOND, caseId, 1, null, " ", null));
        assertThrows(IllegalArgumentException.class, () -> new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.RESOLVE, caseId, 1, null, "reason", null));
        assertThrows(IllegalArgumentException.class, () -> new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.WITHDRAW, caseId, 1, UUID.randomUUID(), "reason", null));
        assertThrows(IllegalArgumentException.class, () -> new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.RESPOND, caseId, Long.MAX_VALUE, null, "text", null));
    }

    @Test
    void fingerprintBindsOperationTextOutcomeAndRequestWithoutLoggingPrivateText() {
        UUID caseId = UUID.randomUUID();
        var command = new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.RESOLVE, caseId, 2, null, "private rationale", "outcome");
        String fingerprint = DisputeRequestFingerprint.lifecycle(command, "actor");
        assertNotEquals(fingerprint, DisputeRequestFingerprint.lifecycle(
            new DisputeLifecycleMutation(DisputeAuthorization.Operation.RESOLVE,
                caseId, 2, null, "private rationale", "other"), "actor"));
        assertFalse(command.toString().contains("private"));
        assertThrows(IllegalArgumentException.class, () -> DisputeRequestFingerprint.lifecycle(
            new DisputeLifecycleMutation(DisputeAuthorization.Operation.RESPOND,
                caseId, 2, null, "\uD800", null), "actor"));
    }

    @Test
    void authorizesMutationAndCommittedResultForEveryRemainingOperation() {
        for (var operation : new DisputeAuthorization.Operation[] {
                DisputeAuthorization.Operation.RESPOND, DisputeAuthorization.Operation.RESOLVE,
                DisputeAuthorization.Operation.WITHDRAW, DisputeAuthorization.Operation.CLOSE}) {
            var authorization = mock(DisputeAuthorization.class);
            var mutations = mock(DisputeIdempotentMutations.class);
            var service = new DisputeCaseApplicationService(authorization, mutations);
            var proof = new DisputeAuthorization.ProofReference(UUID.randomUUID());
            var caller = new DisputeAuthorization.AuthorizedCaller("scope", "actor");
            UUID caseId = UUID.randomUUID();
            UUID key = UUID.randomUUID();
            UUID correlation = UUID.randomUUID();
            var result = new DisputeCaseRepository.MutationResult(caseId, 3, "OPEN", UUID.randomUUID());
            when(authorization.authorizeAttempt(proof, operation, caseId.toString())).thenReturn(caller);
            when(mutations.lifecycle(eq("scope"), eq(key), any(), eq("actor"), eq(correlation), any()))
                .thenAnswer(invocation -> {
                    invocation.getArgument(5, Runnable.class).run();
                    return result;
                });
            switch (operation) {
                case RESPOND -> service.respond(proof, key, caseId, 2, null, "text", correlation);
                case RESOLVE -> service.resolve(proof, key, caseId, 2, "outcome", "text", correlation);
                case WITHDRAW -> service.withdraw(proof, key, caseId, 2, "text", correlation);
                case CLOSE -> service.close(proof, key, caseId, 2, "text", correlation);
                default -> throw new AssertionError();
            }
            var order = inOrder(authorization);
            order.verify(authorization).authorizeAttempt(proof, operation, caseId.toString());
            order.verify(authorization).authorizeNewMutation(proof, operation, caseId.toString(), caller);
            order.verify(authorization).authorizeResult(proof, operation, caseId.toString(), caller, caseId);
        }
    }

    @Test
    void readsValidateLimitsAndDenyUnavailableAuthorityBeforeQuerying() {
        var jdbc = mock(JdbcTemplate.class);
        var authorization = mock(DisputeLifecycleReadAuthorization.class, CALLS_REAL_METHODS);
        var reads = new DisputeLifecycleReads(jdbc, authorization);
        var proof = new DisputeAuthorization.ProofReference(UUID.randomUUID());
        assertThrows(DisputeAuthorization.UnavailableException.class,
            () -> reads.list(proof, "assignment", null, 20));
        assertThrows(DisputeAuthorization.UnavailableException.class,
            () -> reads.history(proof, UUID.randomUUID(), 0, 20));
        assertThrows(IllegalArgumentException.class, () -> reads.list(proof, "assignment", null, 101));
        assertThrows(IllegalArgumentException.class, () -> reads.history(proof, UUID.randomUUID(), -1, 20));
        assertThrows(DisputeAuthorization.DeniedException.class, () -> reads.list(null, "assignment", null, 20));
        verifyNoInteractions(jdbc);
    }
}
