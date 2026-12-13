package lk.gigzlk.reviews;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CandidateCompletionProjectionTests {
  final UUID assignment = UUID.randomUUID(), submission = UUID.randomUUID(), approval = UUID.randomUUID();
  String approved() { return "{\"assignmentId\":\""+assignment+"\",\"contractRevision\":1,\"status\":\"APPROVED\",\"submissionId\":\""+submission+"\",\"submissionRevision\":2,\"approvalId\":\""+approval+"\"}"; }
  CandidateCompletionProjection parse(String text) { return CandidateCompletionProjection.parse(text.getBytes(StandardCharsets.UTF_8),assignment,1,submission,2,approval); }
  @Test void exactCandidateProjectionDoesNotSupplyReviewPolicy() {
    var result = parse(approved()); assertEquals(approval,result.approvalId());
    // No contractId/reviewer/reviewee/completionId invention from an approval ID.
    assertThrows(org.springframework.security.access.AccessDeniedException.class,
        () -> new ReviewSubmissionAuthority().admit(null,assignment));
  }
  @Test void mismatchedReferencesAndRevisionsDeny() {
    for (String source : new String[]{assignment.toString(),submission.toString(),approval.toString()})
      assertThrows(IllegalArgumentException.class,()->parse(approved().replace(source,UUID.randomUUID().toString())));
    assertThrows(IllegalArgumentException.class,()->parse(approved().replace("\"contractRevision\":1","\"contractRevision\":2")));
    assertThrows(IllegalArgumentException.class,()->parse(approved().replace("\"submissionRevision\":2","\"submissionRevision\":1")));
  }
  @Test void nonApprovedStatusesHaveNoInventedEvidence() {
    for (String status : new String[]{"PENDING","MISSING","REJECTED","REVOKED"}) {
      var result=parse("{\"assignmentId\":\""+assignment+"\",\"contractRevision\":1,\"status\":\""+status+"\"}");
      assertNull(result.submissionId()); assertNull(result.approvalId());
      assertThrows(IllegalArgumentException.class,()->parse(approved().replace("APPROVED",status)));
    }
  }
  @Test void malformedExtraPrivateDuplicateAndOversizedFieldsDeny() {
    for(String text:new String[]{approved()+" {}",approved().replace("\"contractRevision\":1","\"contractRevision\":1.0"),
        approved().replace("\"contractRevision\":1","\"contractRevision\":2147483648"),
        approved().replace("\"status\":\"APPROVED\"","\"status\":\"APPROVED\",\"status\":\"APPROVED\""),
        approved().replace("\"status\":\"APPROVED\"","\"status\":\"APPROVED\",\"reviewText\":\"private\"")," ".repeat(8193)})
      assertThrows(IllegalArgumentException.class,()->parse(text));
  }
}
