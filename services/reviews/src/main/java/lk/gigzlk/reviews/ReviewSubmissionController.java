package lk.gigzlk.reviews;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

@RestController
public class ReviewSubmissionController {
  private static final JsonMapper JSON =
      JsonMapper.builder()
          .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
          .build();
  private final ReviewSubmissionAuthority authority;
  private final ReviewSubmissionService service;

  public ReviewSubmissionController(
      ReviewSubmissionAuthority authority, ReviewSubmissionService service) {
    this.authority = authority;
    this.service = service;
  }

  @PostMapping("/internal/v1/reviews/assignments/{assignmentId}/submissions")
  public ResponseEntity<?> submit(
      HttpServletRequest request, @PathVariable String assignmentId, java.io.InputStream input) {
    try {
      var assignment = uuid(assignmentId);
      var admission = authority.admit(request, assignment);
      // Pin admission before inspecting policy-dependent authoring fields.
      var principal = admission.verify();
      if (principal == null)
        throw new org.springframework.security.access.AccessDeniedException("Unavailable");
      var raw = input.readNBytes(20001);
      if (raw.length > 20000) throw new IllegalArgumentException();
      var text =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(raw));
      var body = JSON.readTree(text.toString());
      if (body == null
          || !body.isObject()
          || body.size() != 3
          || !body.has("requestId")
          || !body.has("rating")
          || !body.has("text")
          || !body.get("requestId").isString()
          || !body.get("rating").isIntegralNumber()
          || !body.get("rating").canConvertToInt()
          || !body.get("text").isString()) throw new IllegalArgumentException();
      var command =
          new ReviewSubmissionService.Command(
              uuid(body.get("requestId").asString()),
              assignment,
              body.get("rating").intValue(),
              body.get("text").asString());
      // The service must inherit the immutable HTTP admission identity, not
      // adopt a replacement during its first domain verification.
      var pinned =
          new ReviewSubmissionAuthority.Admission() {
            public ReviewSubmissionAuthority.Principal verify() {
              if (!principal.equals(admission.verify()))
                throw new org.springframework.security.access.AccessDeniedException(
                    "Principal changed");
              return principal;
            }

            public ReviewSubmissionAuthority.Policy requireEligible(UUID id) {
              verify();
              var p = admission.requireEligible(id);
              verify();
              return p;
            }

            public void requireDisclosure(UUID id) {
              verify();
              admission.requireDisclosure(id);
              verify();
            }
          };
      var id = service.submit(pinned, command);
      return response(
          200,
          Map.of("reviewId", id, "requestId", command.requestId(), "state", "RECORDED_PRIVATE"));
    } catch (IllegalArgumentException failure) {
      return response(400, Map.of("code", "INVALID_REVIEW_REQUEST"));
    } catch (ReviewSubmissionService.Conflict failure) {
      return response(409, Map.of("code", "REVIEW_CONFLICT"));
    } catch (Exception failure) {
      return response(503, Map.of("code", "REVIEW_POLICY_UNAVAILABLE"));
    }
  }

  public ResponseEntity<?> submit(HttpServletRequest request, String assignmentId, byte[] raw) {
    return submit(request, assignmentId, new java.io.ByteArrayInputStream(raw));
  }

  private static UUID uuid(String value) {
    if (value == null || !value.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))
      throw new IllegalArgumentException();
    return UUID.fromString(value);
  }

  private static ResponseEntity<?> response(int status, Object value) {
    return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(value);
  }
}
