package lk.gigzlk.operations.replacement;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.UUID;
import lk.gigzlk.operations.transport.OpsMutationAuthority;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

@Component
public class ReplacementAuthority {
  public Admission admit(HttpServletRequest request, String action, UUID resource) {
    throw new AccessDeniedException("REPLACEMENT_AUTHORITY_UNAVAILABLE");
  }

  public interface Admission extends OpsMutationAuthority.Admission {
    /**
     * Independent verified evidence, current original assignment eligibility and exact interval.
     */
    default Incident incident(UUID incident, UUID assignment) {
      throw new AccessDeniedException("Verified incident unavailable");
    }

    /**
     * Current worker eligibility, lifecycle, explicit action permission and Application
     * offer/acceptance authority.
     */
    default void requireCandidate(UUID workflow, UUID candidate, Instant expiresAt) {
      throw new AccessDeniedException("Candidate/offer policy unavailable");
    }

    default void requireHandoff(
        ReplacementTransport.Handoff work,
        ReplacementTransport.HandoffReceipt receipt,
        Original original) {
      throw new AccessDeniedException("Contract receipt/current assignment authority unavailable");
    }

    /**
     * Policy validates time bounds, delivery authority, freshness, resource restrictions and
     * capacity.
     */
    default void requireWorkflow(UUID workflow, UUID originalAssignment, String state) {
      throw new AccessDeniedException("Replacement lifecycle unavailable");
    }
  }

  public record Original(
      String assignmentId,
      UUID workerId,
      Instant startsAt,
      Instant endsAt,
      String state,
      long version) {}

  public record Incident(
      UUID incidentId,
      UUID assignmentId,
      UUID scheduleId,
      UUID workerId,
      UUID evidenceId,
      long evidenceRevision,
      String reason,
      Instant startsAt,
      Instant endsAt) {
    public Incident {
      java.util.Objects.requireNonNull(incidentId);
      java.util.Objects.requireNonNull(assignmentId);
      java.util.Objects.requireNonNull(scheduleId);
      java.util.Objects.requireNonNull(workerId);
      java.util.Objects.requireNonNull(evidenceId);
      if (evidenceRevision < 1
          || !java.util.Set.of("LATE", "NO_SHOW", "EMERGENCY").contains(reason)
          || startsAt == null
          || endsAt == null
          || !endsAt.isAfter(startsAt))
        throw new IllegalArgumentException("Invalid verified incident");
    }
  }
}
