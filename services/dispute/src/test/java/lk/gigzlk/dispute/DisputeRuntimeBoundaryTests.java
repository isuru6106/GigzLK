package lk.gigzlk.dispute;

import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;

class DisputeRuntimeBoundaryTests {
    @Test void omittedProfileKeepsExistingDenial() {
        new DisputeRuntimeBoundary(new MockEnvironment()).afterPropertiesSet();
        assertThrows(DisputeAuthorization.UnavailableException.class,
                () -> new DisputeHttpAuthority().resolve(null));
    }
    @Test void profileDoesNotSupplyIntakeOrFinancialGrants() {
        var env = new MockEnvironment().withProperty("DISPUTE_RUNTIME_PROFILE", "REVIEWED_NON_PRODUCTION");
        env.setActiveProfiles("test");
        new DisputeRuntimeBoundary(env).afterPropertiesSet();
        assertThrows(DisputeAuthorization.UnavailableException.class,
                () -> new DisputeHttpAuthority().resolve(null));
    }
    @Test void invalidAndProductionProfilesCannotActivate() {
        for (var active : Set.of(Set.of("production"), Set.of("test", "prod"), Set.of("staging"), Set.<String>of()))
            assertThrows(IllegalArgumentException.class,
                    () -> DisputeRuntimeBoundary.profile("REVIEWED_NON_PRODUCTION", active, ""));
        assertThrows(IllegalArgumentException.class,
                () -> DisputeRuntimeBoundary.profile("true", Set.of("test"), ""));
        assertThrows(IllegalArgumentException.class,
                () -> DisputeRuntimeBoundary.profile("REVIEWED_NON_PRODUCTION", Set.of("test"), "production"));
    }
}
