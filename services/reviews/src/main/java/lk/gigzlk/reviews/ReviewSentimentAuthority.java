package lk.gigzlk.reviews;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

/** No live source, approval issuer, owner mapping or purge grant is installed. */
@Component
public class ReviewSentimentAuthority {
  public Admission admit(HttpServletRequest request, UUID review) {
    throw denied();
  }
  public interface Admission {
    ReviewSubmissionAuthority.Principal verify();
    /** Current local synchronous assertion; no network call or cached positive under locks. */
    void require(String action, UUID review, UUID owner, long revision, String policy, String fingerprint);
    /** Bind the entire original approval, expiry and deployed-code reference; deny by default. */
    default void requireApproval(UUID review, ReviewSentimentSource.Approval command, String fingerprint) {
      throw denied();
    }
  }
  static AccessDeniedException denied() {
    return new AccessDeniedException("REVIEW_SENTIMENT_UNAVAILABLE");
  }
}
