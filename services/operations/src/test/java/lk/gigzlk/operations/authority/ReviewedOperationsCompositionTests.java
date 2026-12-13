package lk.gigzlk.operations.authority;

import static org.junit.jupiter.api.Assertions.*;

import java.util.Map;
import java.util.UUID;
import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class ReviewedOperationsCompositionTests {
  @Test
  void absentProfileDoesNotInstallAnAcceptingComposition() {
    assertEquals("DISABLED", ReviewedOperationsComposition.profile(Map.of()));
    assertThrows(
        RuntimeException.class,
        () -> ReviewedOperationsComposition.open(Map.of(), new MockEnvironment(), null));
  }

  @Test
  void productionCannotActivateReviewedComposition() {
    for (String active : new String[] {"production", "test,production", "prod", "staging", ""}) {
      assertThrows(
          RuntimeException.class,
          () ->
              ReviewedOperationsComposition.profile(
                  Map.of(
                      "OPERATIONS_RUNTIME_PROFILE",
                      "REVIEWED_NON_PRODUCTION",
                      "SPRING_PROFILES_ACTIVE",
                      active)));
    }
    var environment =
        new MockEnvironment().withProperty("OPERATIONS_RUNTIME_PROFILE", "REVIEWED_NON_PRODUCTION");
    environment.setActiveProfiles("production");
    assertThrows(
        RuntimeException.class,
        () ->
            ReviewedOperationsComposition.open(
                Map.of(
                    "OPERATIONS_RUNTIME_PROFILE",
                    "REVIEWED_NON_PRODUCTION",
                    "SPRING_PROFILES_ACTIVE",
                    "test"),
                environment,
                policy()));
  }

  @Test
  void missingKeysOrRegistrationNeverPermitFallback() {
    var environment =
        new MockEnvironment().withProperty("OPERATIONS_RUNTIME_PROFILE", "REVIEWED_NON_PRODUCTION");
    environment.setActiveProfiles("test");
    var config =
        Map.of(
            "OPERATIONS_RUNTIME_PROFILE",
            "REVIEWED_NON_PRODUCTION",
            "SPRING_PROFILES_ACTIVE",
            "test");
    assertThrows(
        RuntimeException.class,
        () -> ReviewedOperationsComposition.open(config, environment, policy()));
    assertThrows(
        RuntimeException.class,
        () -> ReviewedOperationsComposition.open(config, environment, null));
    assertThrows(
        RuntimeException.class,
        () -> ReviewedOperationsComposition.profile(Map.of("OPERATIONS_RUNTIME_PROFILE", "true")));
  }

  private ReviewedOperationsComposition.LocalPolicy policy() {
    return new ReviewedOperationsComposition.LocalPolicy() {
      public void requireCurrentRegistration() {}

      public void requireAssignmentRead(ScheduleVerifiedPrincipal principal, UUID resource) {}
    };
  }
}
