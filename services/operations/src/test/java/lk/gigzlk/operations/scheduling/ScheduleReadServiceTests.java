package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ScheduleReadServiceTests {

    private final ScheduleReadAuthorization authorization =
            mock(ScheduleReadAuthorization.class);

    private final ScheduleSummaryRepository repository =
            mock(ScheduleSummaryRepository.class);

    private final ScheduleReadService service =
            new ScheduleReadService(authorization, repository);

    private final ScheduleVerifiedPrincipal principal =
            new ScheduleVerifiedPrincipal("synthetic-service", "account");

    private final ScheduleListQuery query = new ScheduleListQuery(
            "synthetic-assignment",
            Instant.parse("2026-12-03T00:00:00Z"),
            Instant.parse("2026-12-04T00:00:00Z")
    );

    @Test
    void defaultAuthorizationDeniesBeforeDatabaseLookup() {
        var deniedService = new ScheduleReadService(
                new UnavailableScheduleReadAuthorization(),
                repository
        );

        assertThrows(
                AccessDeniedException.class,
                () -> deniedService.list(query)
        );

        verifyNoInteractions(repository);
    }

    @Test
    void missingPrincipalDeniesBeforeDatabaseLookup() {
        assertThrows(
                AccessDeniedException.class,
                () -> service.list(query)
        );

        verifyNoInteractions(repository);
    }

    @Test
    void unavailableAuthorizationPreventsDatabaseLookup() {
        when(authorization.requireAuthorizedQuery(query))
                .thenThrow(new IllegalStateException("Synthetic unavailable"));

        assertThrows(
                IllegalStateException.class,
                () -> service.list(query)
        );

        verifyNoInteractions(repository);
    }

    @Test
    void checksAuthorizationBeforeLookupAndBeforeDisclosure() {
        List<ScheduleSummary> results = List.of(summary());

        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(results);

        assertEquals(results, service.list(query));

        var order = inOrder(authorization, repository);
        order.verify(authorization).requireAuthorizedQuery(query);
        order.verify(repository).findOverlapping(query);
        order.verify(authorization).requireAuthorizedDisclosure(
                principal, query, results
        );
    }

    @Test
    void emptyResultsStillRequireDisclosureAuthorization() {
        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(List.of());

        doThrow(new AccessDeniedException("Synthetic disclosure denial"))
                .when(authorization)
                .requireAuthorizedDisclosure(principal, query, List.of());

        assertThrows(
                AccessDeniedException.class,
                () -> service.list(query)
        );
    }

    @Test
    void disclosureDenialPreventsReturningStoredResults() {
        List<ScheduleSummary> results = List.of(summary());

        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(results);

        doThrow(new AccessDeniedException("Synthetic revocation"))
                .when(authorization)
                .requireAuthorizedDisclosure(principal, query, results);

        assertThrows(
                AccessDeniedException.class,
                () -> service.list(query)
        );
    }

    @Test
    void exactlyOneHundredResultsAreAllowed() {
        List<ScheduleSummary> results =
                Collections.nCopies(100, summary());

        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(results);

        assertEquals(100, service.list(query).size());
    }

    @Test
    void oversizedResultsAreRejectedAfterDisclosureAuthorization() {
        List<ScheduleSummary> results =
                Collections.nCopies(101, summary());

        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(results);

        assertThrows(
                ScheduleReadService.WindowTooLargeException.class,
                () -> service.list(query)
        );

        verify(authorization).requireAuthorizedDisclosure(
                principal, query, results
        );
    }

    @Test
    void disclosureDenialTakesPrecedenceOverResultLimit() {
        List<ScheduleSummary> results =
                Collections.nCopies(101, summary());

        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(results);

        doThrow(new AccessDeniedException("Synthetic denial"))
                .when(authorization)
                .requireAuthorizedDisclosure(principal, query, results);

        assertThrows(
                AccessDeniedException.class,
                () -> service.list(query)
        );
    }

    @Test
    void returnedResultsAreAnImmutableSnapshot() {
        var storedResults = new ArrayList<>(List.of(summary()));

        when(authorization.requireAuthorizedQuery(query))
                .thenReturn(principal);
        when(repository.findOverlapping(query)).thenReturn(storedResults);

        List<ScheduleSummary> returned = service.list(query);
        storedResults.clear();

        assertEquals(1, returned.size());
        assertThrows(
                UnsupportedOperationException.class,
                returned::clear
        );
    }

    private ScheduleSummary summary() {
        return new ScheduleSummary(
                UUID.randomUUID(),
                query.assignmentId(),
                query.from(),
                query.until(),
                "Asia/Colombo",
                WorkSchedule.Status.SCHEDULED,
                0L
        );
    }
}