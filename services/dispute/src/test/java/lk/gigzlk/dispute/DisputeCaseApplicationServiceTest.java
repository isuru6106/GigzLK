package lk.gigzlk.dispute;

import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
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
    void openingChecksNewMutationBeforeResultDisclosure() {
        allowOpening();
        var result = result("OPEN", 1);
        stubOpening(result, true);

        assertEquals(result, open());

        var order = inOrder(authorization, mutations);

        order.verify(authorization).authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        );

        order.verify(mutations).openCase(
            eq(caller.callerScope()),
            eq(key),
            eq("assignment-1"),
            eq(caller.accountId()),
            eq("PAYMENT"),
            eq("Payment question"),
            eq(correlationId),
            any(Runnable.class)
        );

        order.verify(authorization).authorizeNewMutation(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1",
            caller
        );

        order.verify(authorization).authorizeResult(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1",
            caller,
            caseId
        );

        order.verifyNoMoreInteractions();
    }

    @Test
    void reviewChecksNewMutationBeforeResultDisclosure() {
        allowReview();
        var result = result("UNDER_REVIEW", 2);
        stubReview(result, true);

        assertEquals(result, review());

        var order = inOrder(authorization, mutations);

        order.verify(authorization).authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.START_REVIEW,
            caseId.toString()
        );

        order.verify(mutations).startReview(
            eq(caller.callerScope()),
            eq(key),
            eq(caseId),
            eq(1L),
            eq(caller.accountId()),
            eq(correlationId),
            any(Runnable.class)
        );

        order.verify(authorization).authorizeNewMutation(
            proof,
            DisputeAuthorization.Operation.START_REVIEW,
            caseId.toString(),
            caller
        );

        order.verify(authorization).authorizeResult(
            proof,
            DisputeAuthorization.Operation.START_REVIEW,
            caseId.toString(),
            caller,
            caseId
        );

        order.verifyNoMoreInteractions();
    }

    @Test
    void deniedOpeningAttemptNeverReachesPersistence() {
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
    void unavailableAttemptNeverReachesPersistence() {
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
    void deniedReviewAttemptNeverReachesPersistence() {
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
    void nullCallerNeverReachesPersistence() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            this::open
        );

        verifyNoInteractions(mutations);
    }

    @Test
    void missingProofNeverReachesDependencies() {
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
                null, key, caseId, 1L, correlationId
            )
        );

        verifyNoInteractions(authorization, mutations);
    }

    @Test
    void deniedNewOpeningPreventsResultDisclosure() {
        allowOpening();
        stubOpening(result("OPEN", 1), true);

        doThrow(new DisputeAuthorization.DeniedException())
            .when(authorization).authorizeNewMutation(
                proof,
                DisputeAuthorization.Operation.OPEN_CASE,
                "assignment-1",
                caller
            );

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            this::open
        );

        verifyNoResultDisclosure();
    }

    @Test
    void unavailableNewReviewPreventsResultDisclosure() {
        allowReview();
        stubReview(result("UNDER_REVIEW", 2), true);

        doThrow(new DisputeAuthorization.UnavailableException())
            .when(authorization).authorizeNewMutation(
                proof,
                DisputeAuthorization.Operation.START_REVIEW,
                caseId.toString(),
                caller
            );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            this::review
        );

        verifyNoResultDisclosure();
    }

    @Test
    void openingReplaySkipsNewMutationAuthorization() {
        allowOpening();
        var result = result("OPEN", 1);
        stubOpening(result, false);

        // A replay must not invoke this failing new-mutation check.
        doThrow(new DisputeAuthorization.DeniedException())
            .when(authorization).authorizeNewMutation(
                proof,
                DisputeAuthorization.Operation.OPEN_CASE,
                "assignment-1",
                caller
            );

        assertEquals(result, open());

        verify(authorization, never()).authorizeNewMutation(
            any(), any(), anyString(), any()
        );

        verify(authorization).authorizeResult(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1",
            caller,
            caseId
        );
    }

    @Test
    void reviewReplaySkipsOriginalTransitionPrerequisites() {
        allowReview();
        var result = result("UNDER_REVIEW", 2);
        stubReview(result, false);

        doThrow(new DisputeAuthorization.DeniedException())
            .when(authorization).authorizeNewMutation(
                proof,
                DisputeAuthorization.Operation.START_REVIEW,
                caseId.toString(),
                caller
            );

        assertEquals(result, review());

        verify(authorization, never()).authorizeNewMutation(
            any(), any(), anyString(), any()
        );

        verify(authorization).authorizeResult(
            proof,
            DisputeAuthorization.Operation.START_REVIEW,
            caseId.toString(),
            caller,
            caseId
        );
    }

    @Test
    void revokedAttemptBlocksSecondAccessBeforePersistence() {
        when(authorization.authorizeAttempt(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1"
        ))
            .thenReturn(caller)
            .thenThrow(new DisputeAuthorization.DeniedException());

        stubOpening(result("OPEN", 1), false);

        open();

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            this::open
        );

        verify(mutations, times(1)).openCase(
            eq(caller.callerScope()),
            eq(key),
            eq("assignment-1"),
            eq(caller.accountId()),
            eq("PAYMENT"),
            eq("Payment question"),
            eq(correlationId),
            any(Runnable.class)
        );
    }

    @Test
    void replayStillRequiresCurrentDisclosurePermission() {
        allowOpening();
        stubOpening(result("OPEN", 1), false);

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

        verify(authorization, never()).authorizeNewMutation(
            any(), any(), anyString(), any()
        );
    }

    @Test
    void disclosureFailureCanRecoverWithSameKey() {
        allowOpening();
        var result = result("OPEN", 1);

        // First call simulates a new mutation; second simulates durable replay.
        when(mutations.openCase(
            eq(caller.callerScope()),
            eq(key),
            eq("assignment-1"),
            eq(caller.accountId()),
            eq("PAYMENT"),
            eq("Payment question"),
            eq(correlationId),
            any(Runnable.class)
        )).thenAnswer(invocation -> {
            Runnable callback = invocation.getArgument(7);
            callback.run();
            return result;
        }).thenReturn(result);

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

        verify(authorization, times(1)).authorizeNewMutation(
            proof,
            DisputeAuthorization.Operation.OPEN_CASE,
            "assignment-1",
            caller
        );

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
    }

    @Test
    void mismatchedReviewResultIsNotDisclosed() {
        allowReview();

        stubReview(
            new DisputeCaseRepository.MutationResult(
                UUID.randomUUID(), 2L,
                "UNDER_REVIEW", UUID.randomUUID()
            ),
            false
        );

        assertThrows(IllegalStateException.class, this::review);

        verifyNoResultDisclosure();
    }

    @Test
    void idempotencyConflictDoesNotAuthorizeNewMutationOrDisclosure() {
        allowOpening();

        when(mutations.openCase(
            eq(caller.callerScope()),
            eq(key),
            eq("assignment-1"),
            eq(caller.accountId()),
            eq("PAYMENT"),
            eq("Payment question"),
            eq(correlationId),
            any(Runnable.class)
        )).thenThrow(
            new DisputeIdempotentMutations.IdempotencyConflictException()
        );

        assertThrows(
            DisputeIdempotentMutations.IdempotencyConflictException.class,
            this::open
        );

        verify(authorization, never()).authorizeNewMutation(
            any(), any(), anyString(), any()
        );

        verifyNoResultDisclosure();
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
                proof, key, caseId, 1L, correlationId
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
            DisputeCaseRepository.MutationResult result,
            boolean newMutation) {

        when(mutations.openCase(
            eq(caller.callerScope()),
            eq(key),
            eq("assignment-1"),
            eq(caller.accountId()),
            eq("PAYMENT"),
            eq("Payment question"),
            eq(correlationId),
            any(Runnable.class)
        )).thenAnswer(invocation -> {
            if (newMutation) {
                Runnable callback = invocation.getArgument(7);
                callback.run();
            }
            return result;
        });
    }

    private void stubReview(
            DisputeCaseRepository.MutationResult result,
            boolean newMutation) {

        when(mutations.startReview(
            eq(caller.callerScope()),
            eq(key),
            eq(caseId),
            eq(1L),
            eq(caller.accountId()),
            eq(correlationId),
            any(Runnable.class)
        )).thenAnswer(invocation -> {
            if (newMutation) {
                Runnable callback = invocation.getArgument(6);
                callback.run();
            }
            return result;
        });
    }

    private void verifyNoResultDisclosure() {
        verify(authorization, never()).authorizeResult(
            any(), any(), anyString(), any(), any()
        );
    }

    private DisputeCaseRepository.MutationResult open() {
        return service.openCase(
            proof, key, "assignment-1",
            "PAYMENT", "Payment question", correlationId
        );
    }

    private DisputeCaseRepository.MutationResult review() {
        return service.startReview(
            proof, key, caseId, 1L, correlationId
        );
    }

    private DisputeCaseRepository.MutationResult result(
            String status, long version) {

        return new DisputeCaseRepository.MutationResult(
            caseId, version, status, UUID.randomUUID()
        );
    }
}