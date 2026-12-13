package lk.gigzlk.reviews;

import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Candidate #323 projection only, NEVER review eligibility or a Spring authority bean.
 * Contract omits contractId, parties and the agreed completionId mapping. */
public record CandidateCompletionProjection(UUID assignmentId, int contractRevision, String status,
    UUID submissionId, Integer submissionRevision, UUID approvalId) {
  private static final JsonMapper JSON = JsonMapper.builder()
      .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
      .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

  public static CandidateCompletionProjection parse(byte[] bytes, UUID assignment, int revision,
      UUID submission, int submissionRevision, UUID approval) {
    try {
      if (bytes == null || bytes.length > 8192 || assignment == null || revision < 1 || submission == null
          || submissionRevision < 1 || approval == null) throw new IllegalArgumentException();
      String text = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
          .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
      JsonNode n = JSON.readTree(text);
      if (n == null || !n.isObject() || !id(n,"assignmentId").equals(assignment)
          || number(n,"contractRevision") != revision || !n.path("status").isString()) throw new IllegalArgumentException();
      String status = n.path("status").stringValue();
      if (status.equals("APPROVED")) {
        fields(n, Set.of("assignmentId","contractRevision","status","submissionId","submissionRevision","approvalId"));
        if (!id(n,"submissionId").equals(submission) || number(n,"submissionRevision") != submissionRevision
            || !id(n,"approvalId").equals(approval)) throw new IllegalArgumentException();
        return new CandidateCompletionProjection(assignment,revision,status,submission,submissionRevision,approval);
      }
      fields(n, Set.of("assignmentId","contractRevision","status"));
      if (!Set.of("PENDING","MISSING","REJECTED","REVOKED").contains(status)) throw new IllegalArgumentException();
      return new CandidateCompletionProjection(assignment,revision,status,null,null,null);
    } catch (Exception ignored) { throw new IllegalArgumentException("COMPLETION_CONTEXT_UNAVAILABLE"); }
  }
  private static UUID id(JsonNode n, String key) {
    if (!n.path(key).isString() || !n.path(key).stringValue().matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"))
      throw new IllegalArgumentException();
    return UUID.fromString(n.path(key).stringValue());
  }
  private static int number(JsonNode n, String key) {
    if (!n.path(key).isIntegralNumber() || !n.path(key).canConvertToInt() || n.path(key).intValue() < 1)
      throw new IllegalArgumentException();
    return n.path(key).intValue();
  }
  private static void fields(JsonNode n, Set<String> expected) {
    if (n.size() != expected.size() || expected.stream().anyMatch(k -> !n.has(k))) throw new IllegalArgumentException();
  }
}
