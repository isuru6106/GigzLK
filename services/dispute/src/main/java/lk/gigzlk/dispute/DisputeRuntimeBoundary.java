package lk.gigzlk.dispute;

import java.util.Set;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/** Configuration validation only; never supplies service, session or case grants. */
@Component
public final class DisputeRuntimeBoundary implements InitializingBean {
    private final Environment environment;

    public DisputeRuntimeBoundary(Environment environment) { this.environment = environment; }

    public static String profile(String value, Set<String> active, String nodeEnvironment) {
        if (!Set.of("DISABLED", "REVIEWED_NON_PRODUCTION").contains(value)
                || (value.equals("REVIEWED_NON_PRODUCTION")
                    && (active.stream().anyMatch(p -> p.equalsIgnoreCase("prod") || p.equalsIgnoreCase("production"))
                        || !(active.contains("test") || active.contains("development"))
                        || "production".equals(nodeEnvironment)
                        || "production".equals(System.getenv("NODE_ENV")))))
            throw new IllegalArgumentException("Reviewed non-production Dispute profile unavailable");
        return value;
    }

    @Override
    public void afterPropertiesSet() {
        profile(environment.getProperty("DISPUTE_RUNTIME_PROFILE", "DISABLED"),
                Set.of(environment.getActiveProfiles()), environment.getProperty("NODE_ENV", ""));
    }
}
