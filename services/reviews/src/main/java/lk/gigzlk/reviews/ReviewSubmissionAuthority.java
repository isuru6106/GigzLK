package lk.gigzlk.reviews;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

@Component
public class ReviewSubmissionAuthority {
  public Admission admit(HttpServletRequest request, UUID assignment) {
    throw new AccessDeniedException("REVIEW_POLICY_UNAVAILABLE");
  }

  public record Principal(String service, UUID account) {
    public Principal {
      if (service == null || !service.matches("[\\x21-\\x7e]{1,200}") || account == null)
        throw new IllegalArgumentException();
    }

    public String scope() {
      return service.length() + ":" + service + ":" + account;
    }
  }

  /** Supplied ONLY by reviewed policy/current eligibility adapters, never by the browser. */
  public record Policy(
      UUID contractId,
      long acceptedContractRevision,
      UUID completionId,
      UUID reviewee,
      String revision,
      String duplicateScope,
      int minimumRating,
      int maximumRating,
      int minimumText,
      int maximumText) {
    public Policy {
      if (contractId == null
          || completionId == null
          || reviewee == null
          || acceptedContractRevision < 1
          || revision == null
          || !revision.matches("[\\x21-\\x7e]{1,100}")
          || duplicateScope == null
          || !duplicateScope.matches("[\\x21-\\x7e]{1,200}")
          || maximumRating < minimumRating
          || minimumText < 0
          || maximumText < minimumText
          || maximumText > 4000)
        throw new IllegalArgumentException("Invalid reviewed policy binding");
    }
  }

  public interface Admission {
    Principal verify();

    Policy requireEligible(UUID assignment);

    void requireDisclosure(UUID assignment);
  }
}
