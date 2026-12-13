package lk.gigzlk.operations.scheduling;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** Test fixtures only; no production identity or worker inference. */
public final class SyntheticSchedules {
  public static UUID worker(String assignment) {
    return UUID.nameUUIDFromBytes(assignment.getBytes(StandardCharsets.UTF_8));
  }

  public static WorkSchedule create(
      String assignment, Instant start, Instant end, String zone, Instant now) {
    return WorkSchedule.createBound(assignment, start, end, zone, now, worker(assignment));
  }

  // Repository read tests deliberately model legacy overlapping historical snapshots.
  public static WorkSchedule createLoose(
      String assignment, Instant start, Instant end, String zone, Instant now) {
    return WorkSchedule.createBound(assignment, start, end, zone, now, UUID.randomUUID());
  }

  public static class Authority extends ScheduleWorkerAuthority {
    @Override
    public UUID worker(String assignment) {
      return SyntheticSchedules.worker(assignment);
    }
  }

  @TestConfiguration(proxyBeanMethods = false)
  public static class Configuration {
    @Bean
    @Primary
    ScheduleWorkerAuthority syntheticScheduleWorker() {
      return new Authority();
    }
  }
}
