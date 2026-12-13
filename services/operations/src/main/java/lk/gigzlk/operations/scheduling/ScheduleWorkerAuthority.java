package lk.gigzlk.operations.scheduling;

import java.util.UUID;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

/** Authoritative current assignment/worker binding, never a caller-supplied worker ID. */
@Component
public class ScheduleWorkerAuthority {
  public UUID worker(String assignmentId) {
    throw new AccessDeniedException("Authoritative schedule worker binding unavailable");
  }
}
