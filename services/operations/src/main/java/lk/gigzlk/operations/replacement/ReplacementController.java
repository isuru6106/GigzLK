package lk.gigzlk.operations.replacement;

import jakarta.servlet.http.HttpServletRequest;
import java.io.InputStream;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import lk.gigzlk.operations.transport.MutationJson;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
public class ReplacementController {
  private final ReplacementAuthority authority;
  private final ReplacementService service;

  public ReplacementController(ReplacementAuthority authority, ReplacementService service) {
    this.authority = authority;
    this.service = service;
  }

  @PostMapping("/internal/v1/operations/assignments/{assignment}/replacements")
  public ResponseEntity<?> trigger(
      HttpServletRequest request, @PathVariable String assignment, InputStream input) {
    return run(
        () -> {
          UUID resource = MutationJson.uuid(assignment);
          var a = authority.admit(request, "TRIGGER", resource);
          var n = MutationJson.object(MutationJson.read(input), "requestId", "incidentId");
          return service.mutate(
              new ReplacementService.Command(
                  "TRIGGER", id(n, "requestId"), resource, id(n, "incidentId"), null, null),
              a);
        });
  }

  @PostMapping("/internal/v1/operations/replacements/{workflow}/offers")
  public ResponseEntity<?> offer(
      HttpServletRequest request, @PathVariable String workflow, InputStream input) {
    return run(
        () -> {
          UUID resource = MutationJson.uuid(workflow);
          var a = authority.admit(request, "OFFER", resource);
          var n =
              MutationJson.object(
                  MutationJson.read(input), "requestId", "candidateId", "expiresAt");
          return service.mutate(
              new ReplacementService.Command(
                  "OFFER",
                  id(n, "requestId"),
                  resource,
                  null,
                  id(n, "candidateId"),
                  Instant.parse(MutationJson.text(n, "expiresAt", 40))),
              a);
        });
  }

  @PostMapping("/internal/v1/operations/replacement-offers/{offer}/{action}")
  public ResponseEntity<?> respond(
      HttpServletRequest request,
      @PathVariable String offer,
      @PathVariable String action,
      InputStream input) {
    return run(
        () -> {
          UUID resource = MutationJson.uuid(offer);
          String verb =
              switch (action) {
                case "accept" -> "ACCEPT";
                case "reject" -> "REJECT";
                case "expire" -> "EXPIRE";
                case "dispatch" -> "DISPATCH_OFFER";
                default -> throw new IllegalArgumentException();
              };
          var a = authority.admit(request, verb, resource);
          var raw = MutationJson.read(input);
          if (verb.equals("DISPATCH_OFFER")) {
            MutationJson.object(raw);
            return service.processOffer(resource, a);
          }
          var n = MutationJson.object(raw, "requestId");
          return service.mutate(
              new ReplacementService.Command(verb, id(n, "requestId"), resource, null, null, null),
              a);
        });
  }

  @PostMapping("/internal/v1/operations/replacements/{workflow}/handoff/{action}")
  public ResponseEntity<?> handoff(
      HttpServletRequest request,
      @PathVariable String workflow,
      @PathVariable String action,
      InputStream input) {
    return run(
        () -> {
          UUID resource = MutationJson.uuid(workflow);
          if (!action.equals("dispatch") && !action.equals("reconcile"))
            throw new IllegalArgumentException();
          var a = authority.admit(request, "HANDOFF", resource);
          MutationJson.object(MutationJson.read(input));
          return service.processHandoff(resource, a, action.equals("reconcile"));
        });
  }

  @GetMapping("/internal/v1/operations/replacements/{workflow}")
  public ResponseEntity<?> lookup(HttpServletRequest request, @PathVariable String workflow) {
    return run(
        () -> {
          UUID id = MutationJson.uuid(workflow);
          return service.lookup(id, authority.admit(request, "LOOKUP", id));
        });
  }

  private static UUID id(tools.jackson.databind.JsonNode n, String field) {
    return MutationJson.uuid(MutationJson.text(n, field, 36));
  }

  private ResponseEntity<?> run(java.util.function.Supplier<Object> action) {
    try {
      return response(200, action.get());
    } catch (IllegalArgumentException failure) {
      return response(400, Map.of("code", "INVALID_OPERATION_REQUEST"));
    } catch (ReplacementService.Conflict
        | lk.gigzlk.operations.scheduling.WorkerIntervals.Overlap
        | DataIntegrityViolationException failure) {
      return response(409, Map.of("code", "OPERATION_CONFLICT"));
    } catch (RuntimeException failure) {
      return response(503, Map.of("code", "OPS_MUTATION_UNAVAILABLE"));
    }
  }

  private static ResponseEntity<?> response(int status, Object value) {
    return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(value);
  }
}
