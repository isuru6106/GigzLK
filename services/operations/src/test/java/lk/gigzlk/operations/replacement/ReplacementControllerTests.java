package lk.gigzlk.operations.replacement;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ReplacementControllerTests {
  private final ReplacementService service = mock(ReplacementService.class);
  private final ReplacementAuthority.Admission admission =
      mock(ReplacementAuthority.Admission.class);
  private final ReplacementAuthority authority =
      new ReplacementAuthority() {
        @Override
        public Admission admit(
            jakarta.servlet.http.HttpServletRequest request, String action, UUID resource) {
          return admission;
        }
      };
  private final ReplacementController controller = new ReplacementController(authority, service);

  private ByteArrayInputStream body(String text) {
    return new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8));
  }

  @Test
  void exactTriggerSchemaHasServerBoundActionAndNoStoreResponse() {
    UUID assignment = UUID.randomUUID(), request = UUID.randomUUID(), incident = UUID.randomUUID();
    when(service.mutate(any(), same(admission))).thenReturn(Map.of("state", "OPEN"));
    var response =
        controller.trigger(
            null,
            assignment.toString(),
            body("{\"requestId\":\"" + request + "\",\"incidentId\":\"" + incident + "\"}"));
    assertEquals(200, response.getStatusCode().value());
    assertEquals("no-store", response.getHeaders().getCacheControl());
    verify(service)
        .mutate(
            new ReplacementService.Command("TRIGGER", request, assignment, incident, null, null),
            admission);
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "{}",
        "{\"requestId\":4,\"incidentId\":true}",
        "{\"requestId\":\"x\",\"incidentId\":\"y\",\"workerId\":\"z\"}",
        "{\"requestId\":\"x\",\"requestId\":\"y\"}"
      })
  void malformedOrExtraFieldsNeverReachTheDomain(String text) {
    assertEquals(
        400,
        controller.trigger(null, UUID.randomUUID().toString(), body(text)).getStatusCode().value());
    verifyNoInteractions(service);
  }

  @Test
  void reconcileCannotAcceptCallerSuppliedAssignmentOrStatus() {
    assertEquals(
        400,
        controller
            .handoff(
                null, UUID.randomUUID().toString(), "reconcile", body("{\"state\":\"CONFIRMED\"}"))
            .getStatusCode()
            .value());
    verifyNoInteractions(service);
  }

  @Test
  void configuredRoutesStillHaveAnIndependentlyDenyingRuntimeAdmission() {
    var denied = new ReplacementController(new ReplacementAuthority(), service);
    var result = denied.trigger(null, UUID.randomUUID().toString(), body("{}"));
    assertEquals(503, result.getStatusCode().value());
    assertEquals("no-store", result.getHeaders().getCacheControl());
    verifyNoInteractions(service);
  }
}
