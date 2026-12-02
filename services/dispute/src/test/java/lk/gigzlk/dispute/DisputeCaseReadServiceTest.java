package lk.gigzlk.dispute;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DisputeCaseReadServiceTest {

    private DisputeCaseReadAuthorization authorization;
    private DisputeCaseSummaryRepository repository;
    private DisputeCaseReadService service;

    private final UUID caseId = UUID.randomUUID();

    private final DisputeAuthorization.ProofReference proof =
        new DisputeAuthorization.ProofReference(UUID.randomUUID());

    private final DisputeAuthorization.AuthorizedCaller caller =
        new DisputeAuthorization.AuthorizedCaller(
            "synthetic-read-scope",
            "synthetic-read-account"
        );

    @BeforeEach
    void setUp() {
        authorization = mock(DisputeCaseReadAuthorization.class);
        repository = mock(DisputeCaseSummaryRepository.class);
        service = new DisputeCaseReadService(
            authorization, repository
        );
    }

    @Test
    void presentSummaryRequiresAuthorizationBeforeAndAfterLookup() {
        var outcome = Optional.of(summary(caseId));

        allowLookup();
        when(repository.findById(caseId)).thenReturn(outcome);

        assertEquals(outcome, service.findSummary(proof, caseId));

        var order = inOrder(authorization, repository);

        order.verify(authorization).authorizeLookup(proof, caseId);
        order.verify(repository).findById(caseId);
        order.verify(authorization).authorizeOutcome(
            proof, caseId, caller, outcome
        );
        order.verifyNoMoreInteractions();
    }

    @Test
    void emptyResultAlsoRequiresOutcomeAuthorization() {
        Optional<DisputeCaseSummary> outcome = Optional.empty();

        allowLookup();
        when(repository.findById(caseId)).thenReturn(outcome);

        assertTrue(service.findSummary(proof, caseId).isEmpty());

        var order = inOrder(authorization, repository);

        order.verify(authorization).authorizeLookup(proof, caseId);
        order.verify(repository).findById(caseId);
        order.verify(authorization).authorizeOutcome(
            proof, caseId, caller, outcome
        );
        order.verifyNoMoreInteractions();
    }

    @Test
    void deniedLookupNeverReachesRepository() {
        when(authorization.authorizeLookup(proof, caseId))
            .thenThrow(new DisputeAuthorization.DeniedException());

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.findSummary(proof, caseId)
        );

        verifyNoInteractions(repository);
        verifyNoOutcomeAuthorization();
    }

    @Test
    void unavailableLookupNeverReachesRepository() {
        when(authorization.authorizeLookup(proof, caseId))
            .thenThrow(new DisputeAuthorization.UnavailableException());

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> service.findSummary(proof, caseId)
        );

        verifyNoInteractions(repository);
        verifyNoOutcomeAuthorization();
    }

    @Test
    void nullCallerNeverReachesRepository() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> service.findSummary(proof, caseId)
        );

        verifyNoInteractions(repository);
        verifyNoOutcomeAuthorization();
    }

    @Test
    void missingProofNeverReachesDependencies() {
        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.findSummary(null, caseId)
        );

        verifyNoInteractions(authorization, repository);
    }

    @Test
    void missingCaseIdNeverReachesDependencies() {
        assertThrows(
            NullPointerException.class,
            () -> service.findSummary(proof, null)
        );

        verifyNoInteractions(authorization, repository);
    }

    @Test
    void deniedOutcomeDoesNotReturnSummary() {
        var outcome = Optional.of(summary(caseId));

        allowLookup();
        when(repository.findById(caseId)).thenReturn(outcome);

        doThrow(new DisputeAuthorization.DeniedException())
            .when(authorization).authorizeOutcome(
                proof, caseId, caller, outcome
            );

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.findSummary(proof, caseId)
        );

        verify(repository).findById(caseId);
    }

    @Test
    void unavailableOutcomeDoesNotReturnSummary() {
        var outcome = Optional.of(summary(caseId));

        allowLookup();
        when(repository.findById(caseId)).thenReturn(outcome);

        doThrow(new DisputeAuthorization.UnavailableException())
            .when(authorization).authorizeOutcome(
                proof, caseId, caller, outcome
            );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> service.findSummary(proof, caseId)
        );
    }

    @Test
    void deniedEmptyOutcomeDoesNotReturnAbsence() {
        Optional<DisputeCaseSummary> outcome = Optional.empty();

        allowLookup();
        when(repository.findById(caseId)).thenReturn(outcome);

        doThrow(new DisputeAuthorization.DeniedException())
            .when(authorization).authorizeOutcome(
                proof, caseId, caller, outcome
            );

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.findSummary(proof, caseId)
        );
    }

    @Test
    void databaseFailureIsNotConvertedIntoEmptyResult() {
        allowLookup();

        var failure = new DataAccessResourceFailureException(
            "Synthetic database failure"
        );

        when(repository.findById(caseId)).thenThrow(failure);

        var thrown = assertThrows(
            DataAccessResourceFailureException.class,
            () -> service.findSummary(proof, caseId)
        );

        assertSame(failure, thrown);
        verifyNoOutcomeAuthorization();
    }

    @Test
    void mismatchedCaseIsNotDisclosed() {
        allowLookup();

        when(repository.findById(caseId)).thenReturn(
            Optional.of(summary(UUID.randomUUID()))
        );

        assertThrows(
            IllegalStateException.class,
            () -> service.findSummary(proof, caseId)
        );

        verifyNoOutcomeAuthorization();
    }

    @Test
    void nullRepositoryOutcomeIsNotTreatedAsAbsence() {
        allowLookup();
        when(repository.findById(caseId)).thenReturn(null);

        assertThrows(
            NullPointerException.class,
            () -> service.findSummary(proof, caseId)
        );

        verifyNoOutcomeAuthorization();
    }

    @Test
    void repeatedReadsRecheckPermission() {
        var outcome = Optional.of(summary(caseId));

        when(authorization.authorizeLookup(proof, caseId))
            .thenReturn(caller)
            .thenThrow(new DisputeAuthorization.DeniedException());

        when(repository.findById(caseId)).thenReturn(outcome);

        assertEquals(outcome, service.findSummary(proof, caseId));

        assertThrows(
            DisputeAuthorization.DeniedException.class,
            () -> service.findSummary(proof, caseId)
        );

        verify(repository, times(1)).findById(caseId);
        verify(authorization, times(1)).authorizeOutcome(
            proof, caseId, caller, outcome
        );
    }

    @Test
    void defaultAdapterPreventsLookupAndOutcomeDisclosure() {
        var adapter = new UnavailableDisputeCaseReadAuthorization();
        var unavailableService = new DisputeCaseReadService(
            adapter, repository
        );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailableService.findSummary(proof, caseId)
        );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> adapter.authorizeOutcome(
                proof, caseId, caller, Optional.empty()
            )
        );

        verifyNoInteractions(repository);
    }

    private void allowLookup() {
        when(authorization.authorizeLookup(proof, caseId))
            .thenReturn(caller);
    }

    private void verifyNoOutcomeAuthorization() {
        verify(authorization, never()).authorizeOutcome(
            any(), any(), any(), any()
        );
    }

    private static DisputeCaseSummary summary(UUID id) {
        Instant created = Instant.parse("2026-12-01T10:00:00Z");

        return new DisputeCaseSummary(
            id,
            "synthetic-assignment",
            "OPEN",
            1L,
            created,
            created
        );
    }
}