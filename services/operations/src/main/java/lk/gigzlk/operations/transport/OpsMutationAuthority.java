package lk.gigzlk.operations.transport;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import lk.gigzlk.operations.attendance.AttendanceEvidenceCommand;
import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import lk.gigzlk.operations.scheduling.WorkSchedule;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

/** Runtime admission consumes proof once; revalidation must use that immutable admission. */
@Component
public class OpsMutationAuthority {
  public Admission admit(HttpServletRequest request, String action, UUID resource) {
    throw new AccessDeniedException("OPS_MUTATION_AUTHORITY_UNAVAILABLE");
  }

  public interface Admission {
    ScheduleVerifiedPrincipal verify();

    void requireAction(String action, UUID resource);

    default void requireSchedule(
        UUID schedule, String assignment, long version, WorkSchedule.Status state) {
      throw new AccessDeniedException("Attendance lifecycle policy unavailable");
    }

    default void requireProof(
        AttendanceEvidenceCommand command, String assignment, boolean recovery) {
      throw new AccessDeniedException("Attendance proof authority unavailable");
    }

    void requireDisclosure(String action, UUID resource);
  }

  public static ScheduleVerifiedPrincipal current(
      Admission admission, ScheduleVerifiedPrincipal admitted, String action, UUID resource) {
    var now = admission.verify();
    if (admitted == null || !admitted.equals(now))
      throw new AccessDeniedException("Principal changed");
    admission.requireAction(action, resource);
    if (!admitted.equals(admission.verify())) throw new AccessDeniedException("Principal changed");
    return admitted;
  }
}
