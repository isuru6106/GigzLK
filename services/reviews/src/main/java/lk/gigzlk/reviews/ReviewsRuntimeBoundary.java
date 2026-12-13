package lk.gigzlk.reviews;

import java.util.List;
import java.util.Set;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/** No completion-eligibility or PRIVATE_ML_APPROVED grant is supplied by profile selection. */
@Component
public final class ReviewsRuntimeBoundary implements InitializingBean {
  private final Environment environment;

  public ReviewsRuntimeBoundary(Environment environment) {
    this.environment = environment;
  }

  public static String profile(String value, Set<String> active, String nodeEnvironment) {
    if (!Set.of("DISABLED", "REVIEWED_NON_PRODUCTION").contains(value)
        || (value.equals("REVIEWED_NON_PRODUCTION")
            && (active.stream()
                    .anyMatch(p -> p.equalsIgnoreCase("production") || p.equalsIgnoreCase("prod"))
                || !(active.contains("test") || active.contains("development"))
                || "production".equals(nodeEnvironment)
                || "production".equals(System.getenv("NODE_ENV")))))
      throw new IllegalArgumentException("Reviewed non-production Reviews profile unavailable");
    return value;
  }

  public static List<String> unresolvedContracts() {
    return List.of(
        "REVIEWS_SERVICE_REGISTRATION",
        "COMPLETION_ELIGIBILITY_LOOKUP",
        "REVIEWER_REVIEWEE_POLICY",
        "PRIVATE_ML_APPROVED_DISCLOSURE");
  }

  @Override
  public void afterPropertiesSet() {
    profile(
        environment.getProperty("REVIEWS_RUNTIME_PROFILE", "DISABLED"),
        Set.of(environment.getActiveProfiles()),
        environment.getProperty("NODE_ENV", ""));
  }
}
