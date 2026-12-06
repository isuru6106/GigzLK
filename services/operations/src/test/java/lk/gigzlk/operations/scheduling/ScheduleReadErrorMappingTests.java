package lk.gigzlk.operations.scheduling;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import lk.gigzlk.operations.authority.AssignmentContextClient;
import lk.gigzlk.operations.authority.AuthSessionClient;
import lk.gigzlk.operations.authority.AuthorityClientException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.CacheControl;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Standalone test-only HTTP host; no controller/mapper is installed in runtime. */
class ScheduleReadErrorMappingTests {
    private static final Instant NOW = Instant.parse("2026-12-06T10:00:00Z");
    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final UUID assignment = UUID.randomUUID(), worker = UUID.randomUUID(), publisher = UUID.randomUUID();
    private final ScheduleListQuery query = new ScheduleListQuery(assignment.toString(), NOW, NOW.plusSeconds(3600));
    private final InboundScheduleReadVerifier inbound = mock(InboundScheduleReadVerifier.class);
    private final AuthSessionClient auth = mock(AuthSessionClient.class);
    private final AssignmentContextClient assignments = mock(AssignmentContextClient.class);
    private final ScheduleReadPermissions permissions = mock(ScheduleReadPermissions.class);
    private final ScheduleSummaryRepository repository = mock(ScheduleSummaryRepository.class);
    private Fixture host;
    private MockMvc http;

    @RestController
    final class Fixture {
        RuntimeException lastFailure;
        RequestBoundScheduleReadAuthorization adapter;
        @GetMapping("/__test/schedules")
        ResponseEntity<?> list() {
            adapter = new RequestBoundScheduleReadAuthorization(inbound, auth, assignments,
                    new ParticipantScheduleReadPolicy(permissions, clock), clock);
            try {
                return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                        .body(new ScheduleReadService(adapter, repository).list(query));
            } catch (RuntimeException failure) {
                lastFailure = failure;
                var mapped = ScheduleReadErrorMapper.map(failure, adapter.failureStage());
                if (mapped.isPresent()) return mapped.get();
                throw failure;
            }
        }
    }
    @BeforeEach void setup() {
        when(inbound.verify(query)).thenReturn(new InboundScheduleReadVerifier.Context("synthetic-service", "synthetic-proof"));
        when(auth.check("synthetic-proof")).thenReturn(new AuthSessionClient.Session(worker, UUID.randomUUID(), NOW.plusSeconds(600), NOW));
        when(assignments.lookup(assignment)).thenReturn(new AssignmentContextClient.Assignment(assignment, UUID.randomUUID(), worker, publisher, "CONTRACT_ACCEPTED", 3, 2, NOW));
        when(permissions.allows(any(), eq(assignment), eq("READ_SCHEDULES"))).thenReturn(true);
        when(repository.findOverlapping(query)).thenReturn(List.of());
        host = new Fixture(); http = MockMvcBuilders.standaloneSetup(host).build();
    }
    private void response(int status, String code) throws Exception {
        http.perform(get("/__test/schedules")).andExpect(status().is(status))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(jsonPath("$.upstreamKind").doesNotExist())
                .andExpect(jsonPath("$.dependency").doesNotExist());
    }
    @Test void invalidInboundProofIs401WithoutCallingDependencies() throws Exception {
        when(inbound.verify(query)).thenThrow(new ScheduleReadAdmissionException(ScheduleReadAdmissionException.Kind.SERVICE_AUTH_INVALID));
        response(401, "SERVICE_AUTH_INVALID");
        verifyNoInteractions(auth, assignments, permissions, repository);
    }
    @Test void inboundServiceGrantDenialIs403NotParticipant404() throws Exception {
        when(inbound.verify(query)).thenThrow(new ScheduleReadAdmissionException(ScheduleReadAdmissionException.Kind.SERVICE_ACCESS_DENIED));
        response(403, "SERVICE_ACCESS_DENIED");
        verifyNoInteractions(auth, assignments, permissions, repository);
    }
    @Test void authoritativelyInvalidUserSessionIs401() throws Exception {
        when(auth.check(anyString())).thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SESSION_INVALID));
        response(401, "SESSION_INVALID"); verifyNoInteractions(assignments, repository);
    }
    @ParameterizedTest @ValueSource(strings = {"SERVICE_AUTH_INVALID", "SERVICE_ACCESS_DENIED"})
    void outboundAuthProofFailureIs503WithInternalKindRetained(String upstream) throws Exception {
        when(auth.check(anyString())).thenThrow(new AuthorityClientException(AuthorityClientException.Kind.valueOf(upstream)));
        response(503, "AUTH_UNAVAILABLE");
        var failure = assertInstanceOf(ScheduleReadDependencyException.class, host.lastFailure);
        assertEquals(ScheduleReadDependencyException.Dependency.AUTH, failure.dependency());
        assertEquals(upstream, failure.upstreamKind().name());
        verifyNoInteractions(assignments, repository);
    }
    @ParameterizedTest @ValueSource(strings = {"SERVICE_AUTH_INVALID", "SERVICE_ACCESS_DENIED"})
    void outboundContractProofFailureIs503WithInternalKindRetained(String upstream) throws Exception {
        when(assignments.lookup(assignment)).thenThrow(new AuthorityClientException(AuthorityClientException.Kind.valueOf(upstream)));
        response(503, "CONTRACT_UNAVAILABLE");
        var failure = assertInstanceOf(ScheduleReadDependencyException.class, host.lastFailure);
        assertEquals(ScheduleReadDependencyException.Dependency.CONTRACT, failure.dependency());
        assertEquals(upstream, failure.upstreamKind().name());
        verifyNoInteractions(repository);
    }
    @ParameterizedTest @ValueSource(strings = {"AUTH_UNAVAILABLE", "CONTRACT_UNAVAILABLE"})
    void dependencyUnavailableRemains503(String kind) throws Exception {
        var error = new AuthorityClientException(AuthorityClientException.Kind.valueOf(kind));
        if (kind.equals("AUTH_UNAVAILABLE")) when(auth.check(anyString())).thenThrow(error);
        else when(assignments.lookup(assignment)).thenThrow(error);
        response(503, kind); verifyNoInteractions(repository);
    }
    @Test void validAdmissionAndSessionPrecedeResource404() throws Exception {
        when(assignments.lookup(assignment)).thenThrow(new AuthorityClientException(AuthorityClientException.Kind.ASSIGNMENT_NOT_FOUND));
        response(404, "SCHEDULES_NOT_FOUND");
        assertEquals(ScheduleReadErrorMapper.Stage.SESSION_VERIFIED, host.adapter.failureStage());
        assertEquals("Schedules are unavailable.", host.lastFailure.getMessage());
        var order = inOrder(inbound, auth, assignments);
        order.verify(inbound).verify(query); order.verify(auth).check("synthetic-proof");
        order.verify(assignments).lookup(assignment);
    }
    @Test void participantPermissionDenialIsConcealed404() throws Exception {
        when(permissions.allows(any(), any(), anyString())).thenReturn(false);
        response(404, "SCHEDULES_NOT_FOUND"); verifyNoInteractions(repository);
    }
    @Test void authorizedEmptyListingIs200WithNoStore() throws Exception {
        http.perform(get("/__test/schedules")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().json("[]"));
        verify(permissions, times(2)).allows(any(), eq(assignment), eq("READ_SCHEDULES"));
    }
    @ParameterizedTest @ValueSource(strings = {"inbound", "auth", "contract", "session"})
    void disclosureRevalidationUsesCurrentErrorStageAndSource(String source) throws Exception {
        if (source.equals("inbound")) doAnswer(invocation -> {
            if (mockingDetails(inbound).getInvocations().size() > 1)
                throw new ScheduleReadAdmissionException(ScheduleReadAdmissionException.Kind.SERVICE_AUTH_INVALID);
            return new InboundScheduleReadVerifier.Context("synthetic-service", "synthetic-proof");
        }).when(inbound).verify(query);
        if (source.equals("auth")) when(auth.check(anyString())).thenReturn(new AuthSessionClient.Session(worker, UUID.randomUUID(), NOW.plusSeconds(600), NOW))
                .thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SERVICE_AUTH_INVALID));
        if (source.equals("contract")) when(assignments.lookup(assignment)).thenReturn(new AssignmentContextClient.Assignment(assignment, UUID.randomUUID(), worker, publisher, "CONTRACT_ACCEPTED", 3, 2, NOW))
                .thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SERVICE_ACCESS_DENIED));
        if (source.equals("session")) when(auth.check(anyString())).thenReturn(new AuthSessionClient.Session(worker, UUID.randomUUID(), NOW.plusSeconds(600), NOW))
                .thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SESSION_INVALID));
        response(source.equals("auth") || source.equals("contract") ? 503 : 401,
                switch(source) { case "auth" -> "AUTH_UNAVAILABLE"; case "contract" -> "CONTRACT_UNAVAILABLE";
                    case "session" -> "SESSION_INVALID"; default -> "SERVICE_AUTH_INVALID"; });
        verify(repository).findOverlapping(query);
    }
    @Test void prematureConcealmentCannotBecome404() {
        for (var stage : List.of(ScheduleReadErrorMapper.Stage.BEFORE_INBOUND, ScheduleReadErrorMapper.Stage.SERVICE_VERIFIED)) {
            assertTrue(ScheduleReadErrorMapper.map(new SchedulesNotFoundException(), stage).isEmpty());
        }
        assertTrue(ScheduleReadErrorMapper.map(new AuthorityClientException(AuthorityClientException.Kind.SESSION_INVALID), ScheduleReadErrorMapper.Stage.BEFORE_INBOUND).isEmpty());
    }
    @Test void rawUnattributedServiceCodesAndGenericFailuresHaveNoGuessedMapping() {
        for (var failure : List.of(new AccessDeniedException("local-context-failure"), new IllegalStateException("storage-detail"),
                new AuthorityClientException(AuthorityClientException.Kind.SERVICE_AUTH_INVALID),
                new AuthorityClientException(AuthorityClientException.Kind.SERVICE_ACCESS_DENIED),
                new AuthorityClientException(AuthorityClientException.Kind.ASSIGNMENT_NOT_FOUND))) {
            assertTrue(ScheduleReadErrorMapper.map(failure, ScheduleReadErrorMapper.Stage.SESSION_VERIFIED).isEmpty());
        }
    }
    @Test @ExtendWith(OutputCaptureExtension.class)
    void internalDiagnosticsRecordOnlyDependencyAndUpstreamCode(CapturedOutput output) throws Exception {
        when(auth.check(anyString())).thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SERVICE_AUTH_INVALID));
        response(503, "AUTH_UNAVAILABLE");
        assertTrue(output.getOut().contains("dependency=AUTH upstreamCode=SERVICE_AUTH_INVALID"));
        assertFalse(output.getAll().contains("synthetic-proof"));
    }
    @Test void disclosureSessionRejectionPrecedesConcealedMixedRowFailure() throws Exception {
        when(repository.findOverlapping(query)).thenReturn(List.of(new ScheduleSummary(UUID.randomUUID(), UUID.randomUUID().toString(),
                NOW, NOW.plusSeconds(100), "Asia/Colombo", WorkSchedule.Status.SCHEDULED, 1)));
        when(auth.check(anyString())).thenReturn(new AuthSessionClient.Session(worker, UUID.randomUUID(), NOW.plusSeconds(600), NOW))
                .thenThrow(new AuthorityClientException(AuthorityClientException.Kind.SESSION_INVALID));
        response(401, "SESSION_INVALID");
        assertEquals(ScheduleReadErrorMapper.Stage.SERVICE_VERIFIED, host.adapter.failureStage());
    }
}
