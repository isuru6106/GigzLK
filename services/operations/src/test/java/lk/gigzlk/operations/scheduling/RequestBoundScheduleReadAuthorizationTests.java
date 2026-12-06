package lk.gigzlk.operations.scheduling;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import lk.gigzlk.operations.authority.AssignmentContextClient;
import lk.gigzlk.operations.authority.AuthSessionClient;
import lk.gigzlk.operations.authority.AuthorityClientException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.access.AccessDeniedException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class RequestBoundScheduleReadAuthorizationTests {
    private static final Instant NOW = Instant.parse("2026-12-06T10:00:00Z");
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final UUID assignmentId = UUID.randomUUID(), contractId = UUID.randomUUID();
    private final UUID worker = UUID.randomUUID(), publisher = UUID.randomUUID(), sessionId = UUID.randomUUID();
    private final ScheduleListQuery query = new ScheduleListQuery(assignmentId.toString(), NOW, NOW.plusSeconds(3600));
    private final InboundScheduleReadVerifier inbound = mock(InboundScheduleReadVerifier.class);
    private final AuthSessionClient auth = mock(AuthSessionClient.class);
    private final AssignmentContextClient assignments = mock(AssignmentContextClient.class);
    // This accepting mock is fixture policy, not an implemented production grant.
    private final ScheduleReadPolicy policy = mock(ScheduleReadPolicy.class);
    private final ScheduleSummaryRepository repository = mock(ScheduleSummaryRepository.class);

    private RequestBoundScheduleReadAuthorization adapter(InboundScheduleReadVerifier verifier, ScheduleReadPolicy readPolicy, Clock time) {
        return new RequestBoundScheduleReadAuthorization(verifier, auth, assignments, readPolicy, time);
    }
    private RequestBoundScheduleReadAuthorization adapter() { return adapter(inbound, policy, clock); }
    private AuthSessionClient.Session session(UUID account, UUID id) {
        return new AuthSessionClient.Session(account, id, NOW.plusSeconds(600), NOW);
    }
    private AssignmentContextClient.Assignment assignment(UUID id, UUID contract, UUID w, UUID p, String state, long revision, long accepted) {
        return new AssignmentContextClient.Assignment(id, contract, w, p, state, revision, accepted, NOW);
    }
    private AssignmentContextClient.Assignment assignment() {
        return assignment(assignmentId, contractId, worker, publisher, "CONTRACT_ACCEPTED", 3, 2);
    }
    private ScheduleSummary row(UUID assignment) {
        return new ScheduleSummary(UUID.randomUUID(), assignment.toString(), NOW, NOW.plusSeconds(1800), "Asia/Colombo", WorkSchedule.Status.SCHEDULED, 4);
    }
    private void available() {
        when(inbound.verify(query)).thenReturn(new InboundScheduleReadVerifier.Context("verified-test-service", "synthetic-delegated-proof"));
        when(auth.check("synthetic-delegated-proof")).thenReturn(session(worker, sessionId));
        when(assignments.lookup(assignmentId)).thenReturn(assignment());
        when(repository.findOverlapping(query)).thenReturn(List.of(row(assignmentId)));
    }

    @Test void checksAllAuthorityBeforeLookupAndAgainBeforeDisclosure() {
        available();
        var results = new ScheduleReadService(adapter(), repository).list(query);
        assertEquals(1, results.size());
        var order = inOrder(inbound, auth, assignments, policy, repository);
        order.verify(inbound).verify(query); order.verify(auth).check("synthetic-delegated-proof");
        order.verify(assignments).lookup(assignmentId); order.verify(policy).requireQuery(any(), eq(query));
        order.verify(repository).findOverlapping(query);
        order.verify(inbound).verify(query); order.verify(auth).check("synthetic-delegated-proof");
        order.verify(assignments).lookup(assignmentId); order.verify(policy).requireDisclosure(any(), eq(query), eq(results));
        verify(auth, never()).close(); verify(assignments, never()).close();
    }
    @Test void publisherAlsoRequiresExplicitPolicy() {
        available(); when(auth.check(anyString())).thenReturn(session(publisher, sessionId));
        new ScheduleReadService(adapter(), repository).list(query);
        verify(policy).requireQuery(argThat(c -> c.principal().accountIdentity().equals(publisher.toString())), eq(query));
    }
    @Test void unavailableInboundVerifierDeniesBeforeDependencies() {
        var service = new ScheduleReadService(adapter(new InboundScheduleReadVerifier() {}, policy, clock), repository);
        assertThrows(AccessDeniedException.class, () -> service.list(query));
        verifyNoInteractions(auth, assignments, policy, repository);
    }
    @Test void unavailableQueryPolicyDeniesBeforeRepository() {
        available();
        var service = new ScheduleReadService(adapter(inbound, new ScheduleReadPolicy() {}, clock), repository);
        assertThrows(AccessDeniedException.class, () -> service.list(query)); verifyNoInteractions(repository);
    }
    @Test void unavailableDisclosurePolicyDoesNotExposeFetchedResults() {
        available();
        var service = new ScheduleReadService(adapter(inbound, new ScheduleReadPolicy() {
            @Override public void requireQuery(Context context, ScheduleListQuery q) { }
        }, clock), repository);
        assertThrows(AccessDeniedException.class, () -> service.list(query)); verify(repository).findOverlapping(query);
    }
    @Test void outsiderCannotBeGrantedAccessByAcceptingPolicy() {
        available(); when(auth.check(anyString())).thenReturn(session(UUID.randomUUID(), sessionId));
        assertThrows(AccessDeniedException.class, () -> new ScheduleReadService(adapter(), repository).list(query));
        verifyNoInteractions(policy, repository);
    }
    @ParameterizedTest @ValueSource(strings = {"SESSION_INVALID", "SERVICE_AUTH_INVALID", "SERVICE_ACCESS_DENIED", "AUTH_UNAVAILABLE"})
    void authFailuresKeepTheirKindsAndPreventRepositoryLookup(String kind) {
        available(); var error = new AuthorityClientException(AuthorityClientException.Kind.valueOf(kind));
        when(auth.check(anyString())).thenThrow(error);
        if (kind.startsWith("SERVICE_")) {
            var wrapped = assertThrows(ScheduleReadDependencyException.class, () -> new ScheduleReadService(adapter(), repository).list(query));
            assertEquals(ScheduleReadDependencyException.Dependency.AUTH, wrapped.dependency());
            assertEquals(error.kind(), wrapped.upstreamKind());
        } else assertSame(error, assertThrows(AuthorityClientException.class, () -> new ScheduleReadService(adapter(), repository).list(query)));
        verifyNoInteractions(assignments, policy, repository);
    }
    @ParameterizedTest @ValueSource(strings = {"SERVICE_AUTH_INVALID", "SERVICE_ACCESS_DENIED", "CONTRACT_UNAVAILABLE"})
    void contractFailuresPreventLookupWithoutInventingPermission(String kind) {
        available(); var error = new AuthorityClientException(AuthorityClientException.Kind.valueOf(kind));
        when(assignments.lookup(assignmentId)).thenThrow(error);
        if (kind.startsWith("SERVICE_")) {
            var wrapped = assertThrows(ScheduleReadDependencyException.class, () -> new ScheduleReadService(adapter(), repository).list(query));
            assertEquals(ScheduleReadDependencyException.Dependency.CONTRACT, wrapped.dependency());
            assertEquals(error.kind(), wrapped.upstreamKind());
        } else assertSame(error, assertThrows(AuthorityClientException.class, () -> new ScheduleReadService(adapter(), repository).list(query)));
        verifyNoInteractions(policy, repository);
    }
    @Test void revocationBetweenLookupAndDisclosurePreventsReturn() {
        available();
        when(auth.check(anyString())).thenReturn(session(worker, sessionId))
                .thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SESSION_INVALID));
        var adapter = adapter();
        assertEquals(AuthorityClientException.Kind.SESSION_INVALID,
                assertThrows(AuthorityClientException.class, () -> new ScheduleReadService(adapter, repository).list(query)).kind());
        verify(repository).findOverlapping(query); verify(policy, never()).requireDisclosure(any(), any(), any());
        assertThrows(AccessDeniedException.class, () -> adapter.requireAuthorizedQuery(query));
    }
    @ParameterizedTest @ValueSource(strings = {"account", "service", "session"})
    void identityOrSessionSubstitutionAfterLookupIsDenied(String change) {
        available();
        if (change.equals("account")) when(auth.check(anyString())).thenReturn(session(worker, sessionId), session(publisher, sessionId));
        if (change.equals("session")) when(auth.check(anyString())).thenReturn(session(worker, sessionId), session(worker, UUID.randomUUID()));
        if (change.equals("service")) when(inbound.verify(query)).thenReturn(
                new InboundScheduleReadVerifier.Context("verified-test-service", "synthetic-delegated-proof"),
                new InboundScheduleReadVerifier.Context("different-verified-service", "synthetic-delegated-proof"));
        assertThrows(AccessDeniedException.class, () -> new ScheduleReadService(adapter(), repository).list(query));
        verify(policy, never()).requireDisclosure(any(), any(), any());
    }
    @ParameterizedTest @ValueSource(strings = {"assignment", "contract", "worker", "publisher", "state", "revision", "acceptedRevision"})
    void changedAssignmentBindingOrRevisionAfterLookupIsDenied(String change) {
        available();
        var changed = assignment(change.equals("assignment") ? UUID.randomUUID() : assignmentId,
                change.equals("contract") ? UUID.randomUUID() : contractId,
                change.equals("worker") ? UUID.randomUUID() : worker,
                change.equals("publisher") ? UUID.randomUUID() : publisher,
                change.equals("state") ? "CANCELLED" : "CONTRACT_ACCEPTED",
                change.equals("revision") ? 4 : 3, change.equals("acceptedRevision") ? 3 : 2);
        when(assignments.lookup(assignmentId)).thenReturn(assignment(), changed);
        assertThrows(AccessDeniedException.class, () -> new ScheduleReadService(adapter(), repository).list(query));
        verify(policy, never()).requireDisclosure(any(), any(), any());
    }
    @Test void permissionWithdrawalAtDisclosureDeniesAndConsumesAttempt() {
        available(); doThrow(new AccessDeniedException("Fixture permission withdrawn")).when(policy).requireDisclosure(any(), any(), any());
        var adapter = adapter();
        assertThrows(AccessDeniedException.class, () -> new ScheduleReadService(adapter, repository).list(query));
        assertThrows(AccessDeniedException.class, () -> adapter.requireAuthorizedDisclosure(
                new ScheduleVerifiedPrincipal("verified-test-service", worker.toString()), query, List.of()));
        verify(auth, times(2)).check(anyString());
    }
    @Test void mixedAssignmentResultsCannotBeDisclosed() {
        available(); when(repository.findOverlapping(query)).thenReturn(List.of(row(assignmentId), row(UUID.randomUUID())));
        assertThrows(AccessDeniedException.class, () -> new ScheduleReadService(adapter(), repository).list(query));
        verify(policy, never()).requireDisclosure(any(), any(), any());
    }
    @Test void disclosureCannotSwapQueryWindow() {
        available(); var adapter = adapter(); var principal = adapter.requireAuthorizedQuery(query);
        var different = new ScheduleListQuery(query.assignmentId(), query.from(), query.until().plusSeconds(1));
        assertThrows(AccessDeniedException.class, () -> adapter.requireAuthorizedDisclosure(principal, different, List.of()));
        verify(auth, times(1)).check(anyString());
    }
    @Test void disclosureCannotSupplyAnotherPrincipal() {
        available(); var adapter = adapter(); adapter.requireAuthorizedQuery(query);
        assertThrows(AccessDeniedException.class, () -> adapter.requireAuthorizedDisclosure(
                new ScheduleVerifiedPrincipal("forged-service", worker.toString()), query, List.of()));
        verify(auth, times(1)).check(anyString());
    }
    @Test void completedAdapterCannotBeReused() {
        available(); var service = new ScheduleReadService(adapter(), repository); service.list(query);
        assertThrows(AccessDeniedException.class, () -> service.list(query)); verify(repository, times(1)).findOverlapping(query);
    }
    @Test void concurrentQueryUseAdmitsOnlyOneAttempt() throws Exception {
        available(); var adapter = adapter();
        try (var threads = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Boolean> action = () -> {
                try { adapter.requireAuthorizedQuery(query); return true; }
                catch (AccessDeniedException denied) { return false; }
            };
            var results = threads.invokeAll(List.of(action, action));
            assertNotEquals(results.get(0).get(), results.get(1).get());
        }
        verify(auth, times(1)).check(anyString());
    }
    @Test void disclosureWithoutQueryCannotBootstrapAnAttempt() {
        available(); var adapter = adapter();
        assertThrows(AccessDeniedException.class, () -> adapter.requireAuthorizedDisclosure(
                new ScheduleVerifiedPrincipal("verified-test-service", worker.toString()), query, List.of()));
        assertThrows(AccessDeniedException.class, () -> adapter.requireAuthorizedQuery(query)); verifyNoInteractions(auth, assignments);
    }
    @Test void opaqueOrNonCanonicalAssignmentDoesNotReachDependencies() {
        var invalid = new ScheduleListQuery("opaque-assignment", query.from(), query.until());
        assertThrows(AccessDeniedException.class, () -> adapter().requireAuthorizedQuery(invalid));
        verifyNoInteractions(inbound, auth, assignments, policy);
    }
    @Test void emptyResultsStillRequireCurrentDisclosureAuthority() {
        available(); when(repository.findOverlapping(query)).thenReturn(List.of());
        assertEquals(List.of(), new ScheduleReadService(adapter(), repository).list(query));
        verify(auth, times(2)).check(anyString()); verify(policy).requireDisclosure(any(), eq(query), eq(List.of()));
    }
    @Test void separateRefreshedSessionRequestsKeepStablePrincipalScope() {
        available(); when(auth.check(anyString())).thenReturn(session(worker, sessionId), session(worker, UUID.randomUUID()));
        assertEquals(adapter().requireAuthorizedQuery(query), adapter().requireAuthorizedQuery(query));
    }
    @Test void renewedTokenWithinSameSessionDoesNotBecomeNewPrincipal() {
        available(); when(inbound.verify(query)).thenReturn(
                new InboundScheduleReadVerifier.Context("verified-test-service", "synthetic-delegated-proof"),
                new InboundScheduleReadVerifier.Context("verified-test-service", "renewed-delegated-proof"));
        when(auth.check("renewed-delegated-proof")).thenReturn(session(worker, sessionId));
        new ScheduleReadService(adapter(), repository).list(query); verify(auth).check("renewed-delegated-proof");
    }
    @ParameterizedTest @ValueSource(strings = {"query", "disclosure"})
    void sessionExpiryDuringPolicyCheckPreventsResult(String stage) {
        available(); var now = new AtomicReference<>(NOW); var time = mock(Clock.class);
        when(time.instant()).thenAnswer(call -> now.get());
        if (stage.equals("query")) doAnswer(call -> { now.set(NOW.plusSeconds(601)); return null; }).when(policy).requireQuery(any(), any());
        else doAnswer(call -> { now.set(NOW.plusSeconds(601)); return null; }).when(policy).requireDisclosure(any(), any(), any());
        assertThrows(AccessDeniedException.class, () -> new ScheduleReadService(adapter(inbound, policy, time), repository).list(query));
        if (stage.equals("query")) verifyNoInteractions(repository);
    }
    @Test void proofContextDoesNotExposeCredentialsInDiagnosticText() {
        assertEquals("InboundScheduleReadContext[redacted]", new InboundScheduleReadVerifier.Context("service", "secret-proof").toString());
        assertThrows(IllegalArgumentException.class, () -> new InboundScheduleReadVerifier.Context("service", "bad\r\nproof"));
    }
}
