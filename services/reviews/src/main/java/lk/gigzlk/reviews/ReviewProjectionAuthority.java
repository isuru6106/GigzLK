package lk.gigzlk.reviews;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

@Component
public class ReviewProjectionAuthority {
  public PrivateReviewProjection.Authority admit(HttpServletRequest request, UUID reviewee) {
    throw new AccessDeniedException("REVIEW_POLICY_UNAVAILABLE");
  }
}
