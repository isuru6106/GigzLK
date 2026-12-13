package lk.gigzlk.operations.authority;

import java.util.HashMap;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/** Startup validation only. Selecting a profile does not install a permission adapter. */
@Component
public final class OperationsRuntimeBoundary implements InitializingBean {
  private final Environment environment;

  public OperationsRuntimeBoundary(Environment environment) {
    this.environment = environment;
  }

  @Override
  public void afterPropertiesSet() {
    var env = new HashMap<String, String>();
    env.put(
        "OPERATIONS_RUNTIME_PROFILE",
        environment.getProperty("OPERATIONS_RUNTIME_PROFILE", "DISABLED"));
    env.put("SPRING_PROFILES_ACTIVE", String.join(",", environment.getActiveProfiles()));
    env.put("NODE_ENV", environment.getProperty("NODE_ENV", ""));
    ReviewedOperationsComposition.profile(env);
  }
}
