package lk.gigzlk.reviews;

import static org.junit.jupiter.api.Assertions.*;

import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;

class ReviewsRuntimeBoundaryTests {
  @Test
  void defaultAndReviewedSelectionNeverSupplyCompletionOrVisibilityAuthority() {
    assertEquals(
        "DISABLED", ReviewsRuntimeBoundary.profile("DISABLED", Set.of("production"), "production"));
    assertEquals(
        "REVIEWED_NON_PRODUCTION",
        ReviewsRuntimeBoundary.profile("REVIEWED_NON_PRODUCTION", Set.of("test"), "test"));
    assertTrue(
        ReviewsRuntimeBoundary.unresolvedContracts().contains("PRIVATE_ML_APPROVED_DISCLOSURE"));
    assertThrows(
        AccessDeniedException.class,
        () -> new ReviewSubmissionAuthority().admit(null, UUID.randomUUID()));
  }

  @Test
  void unknownProductionAndMissingEnvironmentCannotActivate() {
    for (Set<String> active :
        java.util.List.of(
            Set.of("production"),
            Set.of("test", "production"),
            Set.of("prod"),
            Set.<String>of(),
            Set.of("staging")))
      assertThrows(
          RuntimeException.class,
          () -> ReviewsRuntimeBoundary.profile("REVIEWED_NON_PRODUCTION", active, "test"));
    assertThrows(
        RuntimeException.class,
        () -> ReviewsRuntimeBoundary.profile("true", Set.of("test"), "test"));
    assertThrows(
        RuntimeException.class,
        () ->
            ReviewsRuntimeBoundary.profile(
                "REVIEWED_NON_PRODUCTION", Set.of("test"), "production"));
  }
}
