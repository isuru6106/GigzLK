package lk.gigzlk.operations.scheduling;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class ScheduleHttpControllerTests {
    private final ScheduleHttpAuthority factory = mock(ScheduleHttpAuthority.class);
    private final RequestBoundScheduleReadAuthorization admission = mock(RequestBoundScheduleReadAuthorization.class);
    private final ScheduleSummaryRepository repository = mock(ScheduleSummaryRepository.class);
    private final HttpServletRequest request = mock(HttpServletRequest.class);
    private final ScheduleHttpController controller = new ScheduleHttpController(factory, repository);
    private final String assignment = UUID.randomUUID().toString();
    private final Map<String, String> query = Map.of("from", "2026-12-11T00:00:00Z", "until", "2026-12-12T00:00:00Z");
    private void admitted() {
        when(factory.forRequest(request)).thenReturn(admission);
        when(request.getParameterMap()).thenReturn(Map.of("from", new String[]{query.get("from")}, "until", new String[]{query.get("until")}));
        when(admission.requireAuthorizedQuery(any())).thenReturn(new ScheduleVerifiedPrincipal("synthetic-service", "synthetic-account"));
        when(repository.findOverlapping(any())).thenReturn(List.of());
        when(admission.failureStage()).thenReturn(ScheduleReadErrorMapper.Stage.SESSION_VERIFIED);
    }
    @Test void defaultAdmissionNeverReadsStorage() {
        var denied = new ScheduleHttpController(new ScheduleHttpAuthority(), repository);
        assertEquals(401, denied.list(request, assignment, query).getStatusCode().value());
        verifyNoInteractions(repository);
    }
    @Test void authorizedEmptyListRequiresFinalDisclosure() {
        admitted();
        var response = controller.list(request, assignment, query);
        assertEquals(200, response.getStatusCode().value());
        assertEquals(Map.of("schedules", List.of()), response.getBody());
        var order = inOrder(admission, repository);
        order.verify(admission).requireAuthorizedQuery(any());
        order.verify(repository).findOverlapping(any());
        order.verify(admission).requireAuthorizedDisclosure(any(), any(), eq(List.of()));
    }
    @Test void deniedDisclosureDoesNotReturnRows() {
        admitted();
        doThrow(new SchedulesNotFoundException()).when(admission).requireAuthorizedDisclosure(any(), any(), any());
        assertEquals(404, controller.list(request, assignment, query).getStatusCode().value());
    }
    @Test void inboundFailureCannotBecomeInvalidUserSession() {
        when(factory.forRequest(request)).thenThrow(new ScheduleReadAdmissionException(ScheduleReadAdmissionException.Kind.SERVICE_ACCESS_DENIED));
        var response = controller.list(request, assignment, query);
        assertEquals(403, response.getStatusCode().value());
        assertEquals("SERVICE_ACCESS_DENIED", ((ScheduleReadErrorMapper.Body) response.getBody()).code());
        verifyNoInteractions(repository);
    }
    @Test void duplicateAndUnknownQueryFieldsNeverReachPersistence() {
        admitted();
        when(request.getParameterMap()).thenReturn(Map.of("from", new String[]{"one", "two"}));
        assertEquals(400, controller.list(request, assignment, query).getStatusCode().value());
        assertEquals(400, controller.list(request, assignment, Map.of("extra", "value")).getStatusCode().value());
        verifyNoInteractions(repository);
    }
    @Test void dependencyFailureKeepsClassificationAndNoStore() {
        admitted();
        when(admission.requireAuthorizedQuery(any())).thenThrow(new ScheduleReadDependencyException(
                ScheduleReadDependencyException.Dependency.AUTH,
                lk.gigzlk.operations.authority.AuthorityClientException.Kind.SERVICE_AUTH_INVALID));
        var response = controller.list(request, assignment, query);
        assertEquals(503, response.getStatusCode().value());
        assertEquals("AUTH_UNAVAILABLE", ((ScheduleReadErrorMapper.Body) response.getBody()).code());
        assertTrue(response.getHeaders().getCacheControl().contains("no-store"));
    }
}
