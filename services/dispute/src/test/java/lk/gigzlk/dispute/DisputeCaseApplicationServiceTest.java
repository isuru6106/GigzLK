package lk.gigzlk.dispute;

import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

class DisputeCaseApplicationServiceTest {

    private DisputeAuthorization authorization;
    private DisputeIdempotentMutations mutations;
    private DisputeCaseApplicationService service;

    private final DisputeAuthorization.ProofReference proof =
        new DisputeAuthorization.ProofReference(UUID.randomUUID());

    private final DisputeAuthorization.AuthorizedCaller caller =
        new DisputeAuthorization.AuthorizedCaller(
            "test-only-trusted-scope",
            "test-only-account"
        );

    private final UUID key = UUID.randomUUID();
    private final UUID correlationId = UUID.randomUUID();
    private final UUID caseId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        authorization = mock(DisputeAuthorization.class);
        mutations = mock(DisputeIdempotentMutations.class);
        service = new DisputeCaseApplicationService(
            authorization, mutations
        );
    }

    @Test
    void openingUsesAuthorizedIdentityAndChecksResultBeforeReturning() {
        var operation = DisputeAuthorization.Operation.OPEN_CASE;
        var result = result("OPEN", 1);

        allowOpening();
        stubOpening(result);

        assertEquals(result, open());

        var order = inOrder(authorization, mutations);
        order.verify(authorization).authorizeAttempt(
            proof, operation, "assignment-1"
        );
        order.verify(mutations).openCase(
            caller.callerScope(),
            key,
            "assignment-1",
            caller.accountId(),
            "PAYMENT",
            "Payment question",
            correlationId
        );
        order.verify(authorization).authorizeResult(
            proof, operation, "assignment-1", caller, caseId
        );
        order.verifyNoMoreInteractions();
    }

    @Test
    void reviewUsesAuthorizedIdentityAndChecksRequestedCase() {
        var operation = DisputeAuthorization.Operation.START_REVIEW;
        var result = result("UNDER_REVIEW", 2);

        allowReview();
        when(mutations.startReview(
            caller.callerScope(), key, caseId, 1,
            caller.accountId(), correlationId
        )).thenReturn(result);

        assertEquals(result, review());

        var order = inOrder(authorization, mutations);
        order.verify(authorization).authorizeAttempt(
            proof, operation, caseId.toString()
        );
        order.verify(mutations).startReview(
            caller.callerScope(), key, caseId, 1,
            caller.accountId(), correlationId
        );
        order.verify(authorization).authorizeResult(
            proof, operation, caseId.toString(), caller, caseId
        );
        order.verifyNoMoreInteractions();
    }

    @Test
    void deniedOpeningDoesNotReachPersistence() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        )).thenThrow(new DisputeAuthorization.DeniedException());

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            this::open
        );

        verifyNoInteractions(mutations);
    }

    @Test
    void unavailableOpeningContextDoesNotReachPersistence() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        )).thenThrow(new DisputeAuthorization.UnavailableException());

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            this::open
        );

        verifyNoInteractions(mutations);
    }

    @Test
    void deniedReviewDoesNotReachPersistence() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.START_REVIEW,
            caseId.toString()
        )).thenThrow(new DisputeAuthorization.DeniedException());

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            this::review
        );

        verifyNoInteractions(mutations);
    }

    @Test
    void nullAuthorizationResultDoesNotReachPersistence() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            this::open
        );

        verifyNoInteractions(mutations);
    }

    @Test
    void missingProofDoesNotReachAuthorizationOrPersistence() {
        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.openCase(
                null, key, "assignment-1",
                "PAYMENT", "Payment question", correlationId
            )
        );

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.startReview(
                null, key, caseId, 1, correlationId
            )
        );

        verifyNoInteractions(authorization, mutations);
    }

    @Test
    void repeatedResultStillRequiresAuthorizationOnEveryAttempt() {
        var result = result("OPEN", 1);

        allowOpening();
        stubOpening(result);

        assertEquals(result, open());
        assertEquals(result, open());

        verify(authorization, times(2)).authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        );

        verify(authorization, times(2)).authorizeResult(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1",
            caller,
            caseId
        );

        verify(mutations, times(2)).openCase(
            caller.callerScope(), key, "assignment-1",
            caller.accountId(), "PAYMENT",
            "Payment question", correlationId
        );
    }

    @Test
    void revokedAuthorizationBlocksRetryBeforePersistence() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        ))
            .thenReturn(caller)
            .thenThrow(new DisputeAuthorization.DeniedException());

        stubOpening(result("OPEN", 1));

        open();

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            this::open
        );

        verify(mutations, times(1)).openCase(
            caller.callerScope(), key, "assignment-1",
            caller.accountId(), "PAYMENT",
            "Payment question", correlationId
        );

        verify(authorization, times(1)).authorizeResult(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1",
            caller,
            caseId
        );
    }

    @Test
    void disclosureDenialPreventsReturningMutationResult() {
        allowOpening();
        stubOpening(result("OPEN", 1));

        doThrow(new DisputeAuthorization.DeniedException())
            .when(authorization).authorizeResult(
                proof,
                DisputeAuthorization.Operation.OPEN_CASE,
                "assignment-1",
                caller,
                caseId
            );

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            this::open
        );

        verify(mutations).openCase(
            caller.callerScope(), key, "assignment-1",
            caller.accountId(), "PAYMENT",
            "Payment question", correlationId
        );
    }

    @Test
    void unavailableDisclosureCanRecoverUsingSameOperationKey() {
        var result = result("OPEN", 1);

        allowOpening();
        stubOpening(result);

        doThrow(new DisputeAuthorization.UnavailableException())
            .doNothing()
            .when(authorization).authorizeResult(
                proof,
                DisputeAuthorization.Operation.OPEN_CASE,
                "assignment-1",
                caller,
                caseId
            );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            this::open
        );

        assertEquals(result, open());

        verify(mutations, times(2)).openCase(
            caller.callerScope(), key, "assignment-1",
            caller.accountId(), "PAYMENT",
            "Payment question", correlationId
        );
    }

    @Test
    void reviewRejectsResultForAnotherCase() {
        allowReview();

        when(mutations.startReview(
            caller.callerScope(), key, caseId, 1,
            caller.accountId(), correlationId
        )).thenReturn(new DisputeCaseRepository.MutationResult(
            UUID.randomUUID(), 2, "UNDER_REVIEW", UUID.randomUUID()
        ));

        assertThrows(IllegalStateException.class, this::review);

        verify(authorization, never()).authorizeResult(
            any(), any(), anyString(), any(), any()
        );
    }

    @Test
    void persistenceFailureDoesNotTriggerResultDisclosure() {
        allowOpening();

        when(mutations.openCase(
            caller.callerScope(), key, "assignment-1",
            caller.accountId(), "PAYMENT",
            "Payment question", correlationId
        )).thenThrow(
            new DisputeIdempotentMutations.IdempotencyConflictException()
        );

        assertThrows(
            DisputeIdempotentMutations.IdempotencyConflictException.class,
            this::open
        );

        verify(authorization, never()).authorizeResult(
            any(), any(), anyString(), any(), any()
        );
    }

    @Test
    void defaultUnavailableAdapterPreventsPersistence() {
        var unavailableService = new DisputeCaseApplicationService(
            new UnavailableDisputeAuthorization(),
            mutations
        );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailableService.openCase(
                proof, key, "assignment-1",
                "PAYMENT", "Payment question", correlationId
            )
        );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailableService.startReview(
                proof, key, caseId, 1, correlationId
            )
        );

        verifyNoInteractions(mutations);
    }

    private void allowOpening() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        )).thenReturn(caller);
    }

    private void allowReview() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.START_REVIEW,
            caseId.toString()
        )).thenReturn(caller);
    }

    private void stubOpening(
            DisputeCaseRepository.MutationResult result) {

        when(mutations.openCase(
            caller.callerScope(), key, "assignment-1",
            caller.accountId(), "PAYMENT",
            "Payment question", correlationId
        )).thenReturn(result);
    }

    private DisputeCaseRepository.MutationResult open() {
        return service.openCase(
            proof, key, "assignment-1",
            "PAYMENT", "Payment question", correlationId
        );
    }

    private DisputeCaseRepository.MutationResult review() {
        return service.startReview(
            proof, key, caseId, 1, correlationId
        );
    }

    private DisputeCaseRepository.MutationResult result(
            String status, long version) {

        return new DisputeCaseRepository.MutationResult(
            caseId, version, status, UUID.randomUUID()
        );
    }
}