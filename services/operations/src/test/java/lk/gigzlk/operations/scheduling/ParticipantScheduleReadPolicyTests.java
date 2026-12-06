package lk.gigzlk.operations.scheduling;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import lk.gigzlk.operations.authority.AssignmentContextClient;
import lk.gigzlk.operations.authority.AuthSessionClient;
import lk.gigzlk.operations.authority.AuthorityClientException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.access.AccessDeniedException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Authority is synthetic; the policy itself is the real isolated implementation. */
class ParticipantScheduleReadPolicyTests {
    private static final Instant NOW = Instant.parse("2026-12-06T10:00:00Z");
    private final UUID assignmentId = UUID.randomUUID(), contractId = UUID.randomUUID();
    private final UUID worker = UUID.randomUUID(), publisher = UUID.randomUUID(), sessionId = UUID.randomUUID();
    private final ScheduleListQuery query = new ScheduleListQuery(assignmentId.toString(), NOW, NOW.plusSeconds(3600));
    private final InboundScheduleReadVerifier inbound = mock(InboundScheduleReadVerifier.class);
    private final AuthSessionClient auth = mock(AuthSessionClient.class);
    private final AssignmentContextClient assignments = mock(AssignmentContextClient.class);
    private final ScheduleReadPermissions permissions = mock(ScheduleReadPermissions.class);
    private final ScheduleSummaryRepository repository = mock(ScheduleSummaryRepository.class);
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);

    private AuthSessionClient.Session session(UUID account, UUID id) {
        return new AuthSessionClient.Session(account, id, NOW.plusSeconds(600), NOW);
    }
    private AssignmentContextClient.Assignment assignment(UUID id, UUID w, UUID p, String state) {
        return new AssignmentContextClient.Assignment(id, contractId, w, p, state, 3, 2, NOW);
    }
    private AssignmentContextClient.Assignment assignment() {
        return assignment(assignmentId, worker, publisher, "CONTRACT_ACCEPTED");
    }
    private ScheduleReadPolicy.Context context(UUID account, AssignmentContextClient.Assignment assignment) {
        return new ScheduleReadPolicy.Context(new ScheduleVerifiedPrincipal("synthetic-service", account.toString()),
                session(account, sessionId), assignment);
    }
    private ScheduleReadPolicy.Context context() { return context(worker, assignment()); }
    private ParticipantScheduleReadPolicy policy() { return new ParticipantScheduleReadPolicy(permissions, clock); }
    private ScheduleReadService service() {
        return new ScheduleReadService(new RequestBoundScheduleReadAuthorization(inbound, auth, assignments, policy(), clock), repository);
    }
    private ScheduleSummary row(UUID assignment) {
        return new ScheduleSummary(UUID.randomUUID(), assignment.toString(), NOW, NOW.plusSeconds(1800),
                "Asia/Colombo", WorkSchedule.Status.SCHEDULED, 1);
    }
    @BeforeEach void available() {
        when(inbound.verify(query)).thenReturn(new InboundScheduleReadVerifier.Context("synthetic-service", "synthetic-proof"));
        when(auth.check("synthetic-proof")).thenReturn(session(worker, sessionId));
        when(assignments.lookup(assignmentId)).thenReturn(assignment());
        when(permissions.allows(any(), eq(assignmentId), eq("READ_SCHEDULES"))).thenReturn(true);
        when(repository.findOverlapping(query)).thenReturn(List.of(row(assignmentId)));
    }

    @ParameterizedTest @ValueSource(strings = {"worker", "publisher"})
    void participantWithExactPermissionCanReadAndIsCheckedAgain(String participant) {
        var account = participant.equals("worker") ? worker : publisher;
        when(auth.check(anyString())).thenReturn(session(account, sessionId));
        assertEquals(1, service().list(query).size());
        verify(permissions, times(2)).allows(argThat(c -> c.session().accountId().equals(account)),
                eq(assignmentId), eq("READ_SCHEDULES"));
        verify(permissions, never()).allows(any(), any(), eq("READ_ASSIGNMENT"));
    }
    @Test void membershipWithoutReadPermissionIsConcealed() {
        when(permissions.allows(any(), any(), anyString())).thenReturn(false);
        concealed(() -> service().list(query));
        verifyNoInteractions(repository);
    }
    @Test void permissionForDifferentAssignmentOrContractLookupDoesNotGrantScheduleRead() {
        var scoped = new ScheduleReadPermissions() {
            @Override public boolean allows(ScheduleReadPolicy.Context c, UUID id, String permission) {
                return id.equals(UUID.fromString("11111111-1111-4111-8111-111111111111"))
                        || permission.equals("READ_ASSIGNMENT");
            }
        };
        concealed(() -> new ParticipantScheduleReadPolicy(scoped, clock).requireQuery(context(), query));
    }
    @Test void outsiderCannotGainAccessEvenWithReadPermissionOrAnAdminRoleElsewhere() {
        when(auth.check(anyString())).thenReturn(session(UUID.randomUUID(), sessionId));
        concealed(() -> service().list(query));
        verifyNoInteractions(permissions, repository);
    }
    @ParameterizedTest @ValueSource(strings = {"CANCELLED", "REPLACED", "COMPLETED", "PENDING", "ADMIN_EXCEPTION", "contract_accepted"})
    void nonAcceptedLifecycleIsConcealed(String state) {
        when(assignments.lookup(assignmentId)).thenReturn(assignment(assignmentId, worker, publisher, state));
        concealed(() -> service().list(query));
        verifyNoInteractions(repository);
    }
    @Test void missingNullAndUnauthorizedAssignmentsShareTheSameOutcome() {
        when(assignments.lookup(assignmentId)).thenThrow(new AuthorityClientException(AuthorityClientException.Kind.ASSIGNMENT_NOT_FOUND));
        concealed(() -> service().list(query));
        doReturn(null).when(assignments).lookup(assignmentId);
        concealed(() -> service().list(query));
        when(assignments.lookup(assignmentId)).thenReturn(assignment(assignmentId, UUID.randomUUID(), UUID.randomUUID(), "CONTRACT_ACCEPTED"));
        concealed(() -> service().list(query));
        verifyNoInteractions(repository);
    }
    @Test void assignmentMismatchAndParticipantMismatchAreConcealed() {
        concealed(() -> policy().requireQuery(context(worker, assignment(UUID.randomUUID(), worker, publisher, "CONTRACT_ACCEPTED")), query));
        concealed(() -> policy().requireQuery(context(UUID.randomUUID(), assignment()), query));
        concealed(() -> policy().requireQuery(context(worker, assignment(assignmentId, worker, worker, "CONTRACT_ACCEPTED")), query));
    }
    @Test void policyHasNoAdminOrHistoricalOverrideAndDeniesByDefault() {
        var denied = new ParticipantScheduleReadPolicy(new ScheduleReadPermissions() {}, clock);
        concealed(() -> denied.requireQuery(context(), query));
        concealed(() -> policy().requireQuery(context(worker, assignment(assignmentId, worker, publisher, "REPLACED")), query));
    }
    @Test void authorizedEmptyCollectionStillRequiresFinalPermission() {
        when(repository.findOverlapping(query)).thenReturn(List.of());
        assertEquals(List.of(), service().list(query));
        verify(permissions, times(2)).allows(any(), eq(assignmentId), eq("READ_SCHEDULES"));
    }
    @Test void lostPermissionAfterLookupDeniesEvenEmptyDisclosure() {
        when(permissions.allows(any(), any(), anyString())).thenReturn(true, false);
        when(repository.findOverlapping(query)).thenReturn(List.of());
        concealed(() -> service().list(query));
        verify(repository).findOverlapping(query);
    }
    @Test void permissionChangesDuringRepositoryLookupAreObservedAtDisclosure() {
        var allowed = new AtomicBoolean(true);
        when(permissions.allows(any(), any(), anyString())).thenAnswer(invocation -> allowed.get());
        when(repository.findOverlapping(query)).thenAnswer(invocation -> {
            allowed.set(false); return List.of(row(assignmentId));
        });
        concealed(() -> service().list(query));
    }
    @ParameterizedTest @ValueSource(strings = {"account", "service", "session", "participant", "lifecycle", "revision", "contract"})
    void authorityChangesBeforeDisclosurePreventReturn(String change) {
        if (change.equals("account")) when(auth.check(anyString())).thenReturn(session(worker, sessionId), session(publisher, sessionId));
        if (change.equals("session")) when(auth.check(anyString())).thenReturn(session(worker, sessionId), session(worker, UUID.randomUUID()));
        if (change.equals("service")) when(inbound.verify(query)).thenReturn(
                new InboundScheduleReadVerifier.Context("synthetic-service", "synthetic-proof"),
                new InboundScheduleReadVerifier.Context("another-service", "synthetic-proof"));
        if (change.equals("participant")) when(assignments.lookup(assignmentId)).thenReturn(assignment(), assignment(assignmentId, UUID.randomUUID(), publisher, "CONTRACT_ACCEPTED"));
        if (change.equals("lifecycle")) when(assignments.lookup(assignmentId)).thenReturn(assignment(), assignment(assignmentId, worker, publisher, "CANCELLED"));
        if (change.equals("revision")) when(assignments.lookup(assignmentId)).thenReturn(assignment(), new AssignmentContextClient.Assignment(assignmentId, contractId, worker, publisher, "CONTRACT_ACCEPTED", 4, 2, NOW));
        if (change.equals("contract")) when(assignments.lookup(assignmentId)).thenReturn(assignment(), new AssignmentContextClient.Assignment(assignmentId, UUID.randomUUID(), worker, publisher, "CONTRACT_ACCEPTED", 3, 2, NOW));
        assertThrows(AccessDeniedException.class, () -> service().list(query));
        verify(repository).findOverlapping(query);
    }
    @Test void missingAssignmentAtDisclosureUsesSameConcealment() {
        when(assignments.lookup(assignmentId)).thenReturn(assignment())
                .thenThrow(new AuthorityClientException(AuthorityClientException.Kind.ASSIGNMENT_NOT_FOUND));
        concealed(() -> service().list(query));
        verify(repository).findOverlapping(query);
    }
    @Test void revokedSessionPreservesSessionInvalidClassification() {
        var invalid = new AuthorityClientException(AuthorityClientException.Kind.SESSION_INVALID);
        when(auth.check(anyString())).thenReturn(session(worker, sessionId)).thenThrow(invalid);
        assertSame(invalid, assertThrows(AuthorityClientException.class, () -> service().list(query)));
    }
    @ParameterizedTest @ValueSource(strings = {"SERVICE_AUTH_INVALID", "SERVICE_ACCESS_DENIED", "AUTH_UNAVAILABLE"})
    void outboundAuthFailuresAreNotRelabelledAsUserSessionFailures(String kind) {
        var error = new AuthorityClientException(AuthorityClientException.Kind.valueOf(kind));
        when(auth.check(anyString())).thenThrow(error);
        if (kind.startsWith("SERVICE_")) {
            var wrapped = assertThrows(ScheduleReadDependencyException.class, () -> service().list(query));
            assertEquals(ScheduleReadDependencyException.Dependency.AUTH, wrapped.dependency());
            assertEquals(error.kind(), wrapped.upstreamKind());
        } else assertSame(error, assertThrows(AuthorityClientException.class, () -> service().list(query)));
    }
    @ParameterizedTest @ValueSource(strings = {"SERVICE_AUTH_INVALID", "SERVICE_ACCESS_DENIED", "CONTRACT_UNAVAILABLE"})
    void outboundContractFailuresRemainDistinctFromConcealedResourcesAndSessions(String kind) {
        var error = new AuthorityClientException(AuthorityClientException.Kind.valueOf(kind));
        when(assignments.lookup(assignmentId)).thenThrow(error);
        if (kind.startsWith("SERVICE_")) {
            var wrapped = assertThrows(ScheduleReadDependencyException.class, () -> service().list(query));
            assertEquals(ScheduleReadDependencyException.Dependency.CONTRACT, wrapped.dependency());
            assertEquals(error.kind(), wrapped.upstreamKind());
        } else assertSame(error, assertThrows(AuthorityClientException.class, () -> service().list(query)));
    }
    @Test void inboundServiceProofFailureIsNotConvertedIntoSessionInvalidOrNotFound() {
        var invalid = new AccessDeniedException("synthetic inbound service proof invalid");
        when(inbound.verify(query)).thenThrow(invalid);
        assertSame(invalid, assertThrows(AccessDeniedException.class, () -> service().list(query)));
        verifyNoInteractions(auth, assignments, permissions, repository);
    }
    @Test void actualRowsMustBelongToTheRequestedAssignment() {
        when(repository.findOverlapping(query)).thenReturn(List.of(row(UUID.randomUUID())));
        concealed(() -> service().list(query));
    }
    @Test void sessionExpiryDuringPermissionCheckDeniesDisclosure() {
        var time = new AtomicReference<>(NOW);
        var changingClock = new Clock() {
            @Override public java.time.ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(java.time.ZoneId zone) { return this; }
            @Override public Instant instant() { return time.get(); }
        };
        var permission = new ScheduleReadPermissions() {
            @Override public boolean allows(ScheduleReadPolicy.Context c, UUID id, String name) {
                time.set(NOW.plusSeconds(601)); return true;
            }
        };
        assertThrows(AccessDeniedException.class,
                () -> new ParticipantScheduleReadPolicy(permission, changingClock).requireDisclosure(context(), query, List.of()));
    }
    @Test void laterRevocationCannotRetractAnAlreadyReturnedListing() {
        var result = service().list(query);
        when(permissions.allows(any(), any(), anyString())).thenReturn(false);
        assertEquals(1, result.size());
        concealed(() -> service().list(query));
    }
    private void concealed(org.junit.jupiter.api.function.Executable call) {
        var error = assertThrows(SchedulesNotFoundException.class, call);
        assertEquals("SCHEDULES_NOT_FOUND", error.code());
        assertEquals("Schedules are unavailable.", error.getMessage());
    }
}
