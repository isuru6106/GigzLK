package lk.gigzlk.operations.transport;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.UUID;
import lk.gigzlk.operations.attendance.*;
import lk.gigzlk.operations.scheduling.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.bind.annotation.*;

@RestController
public class OpsMutationController {
  private final OpsMutationAuthority authority;
  private final JdbcTemplate jdbc;
  private final PlatformTransactionManager transactions;
  private final EmergencyReportService emergencies;

  public OpsMutationController(
      OpsMutationAuthority authority,
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      EmergencyReportService emergencies) {
    this.authority = authority;
    this.jdbc = jdbc;
    this.transactions = transactions;
    this.emergencies = emergencies;
  }

  @PostMapping("/internal/v1/operations/schedules/{scheduleId}/attendance/{action}")
  public ResponseEntity<?> attendance(
      HttpServletRequest request,
      @PathVariable String scheduleId,
      @PathVariable String action,
      java.io.InputStream input) {
    try {
      var id = MutationJson.uuid(scheduleId);
      var transition =
          switch (action) {
            case "check-in" -> AttendanceAction.CHECK_IN;
            case "check-out" -> AttendanceAction.CHECK_OUT;
            default -> throw new IllegalArgumentException();
          };
      var name = "ATTENDANCE_" + transition.name();
      var admission = authority.admit(request, name, id);
      var principal = admission.verify();
      OpsMutationAuthority.current(admission, principal, name, id);
      var node =
          MutationJson.object(
              MutationJson.read(input), "scheduleVersion", "issuer", "proofId", "payloadDigest");
      var version = MutationJson.text(node, "scheduleVersion", 19);
      if (!version.matches("0|[1-9][0-9]{0,18}")) throw new IllegalArgumentException();
      var command =
          new AttendanceEvidenceCommand(
              id,
              transition,
              Long.parseLong(version),
              MutationJson.text(node, "issuer", 100),
              MutationJson.uuid(MutationJson.text(node, "proofId", 36)),
              MutationJson.text(node, "payloadDigest", 64));
      var bound =
          new AttendanceAuthorization() {
            public ScheduleVerifiedPrincipal verifyAttempt(UUID schedule, AttendanceAction verb) {
              if (!id.equals(schedule) || transition != verb)
                throw new AccessDeniedException("Binding changed");
              return OpsMutationAuthority.current(admission, principal, name, id);
            }

            public void requireAuthorizedAction(
                ScheduleVerifiedPrincipal supplied,
                AttendanceAction verb,
                UUID schedule,
                String assignment,
                long revision,
                WorkSchedule.Status state) {
              if (!principal.equals(supplied)) throw new AccessDeniedException("Principal changed");
              verifyAttempt(schedule, verb);
              admission.requireSchedule(schedule, assignment, revision, state);
              verifyAttempt(schedule, verb);
            }
          };
      var proof =
          new AttendanceEvidenceAuthorization() {
            public void requireFreshProof(
                ScheduleVerifiedPrincipal p, AttendanceEvidenceCommand c, String assignment) {
              check(p, c, assignment, false);
            }

            public void requireAuthorizedRecovery(
                ScheduleVerifiedPrincipal p, AttendanceEvidenceCommand c, String assignment) {
              check(p, c, assignment, true);
            }

            private void check(
                ScheduleVerifiedPrincipal p,
                AttendanceEvidenceCommand c,
                String assignment,
                boolean recovery) {
              if (!principal.equals(p) || !command.equals(c))
                throw new AccessDeniedException("Proof binding changed");
              OpsMutationAuthority.current(admission, principal, name, id);
              admission.requireProof(c, assignment, recovery);
              OpsMutationAuthority.current(admission, principal, name, id);
            }
          };
      var time =
          new AttendanceService(jdbc, bound, proof, transactions).recordWithEvidence(command);
      OpsMutationAuthority.current(admission, principal, name, id);
      admission.requireDisclosure(name, id);
      OpsMutationAuthority.current(admission, principal, name, id);
      return response(200, Map.of("scheduleId", id, "action", transition, "recordedAt", time));
    } catch (RuntimeException failure) {
      return failure(failure);
    }
  }

  public ResponseEntity<?> attendance(
      HttpServletRequest request, String scheduleId, String action, byte[] raw) {
    return attendance(request, scheduleId, action, new java.io.ByteArrayInputStream(raw));
  }

  @PostMapping("/internal/v1/operations/assignments/{assignmentId}/emergencies")
  public ResponseEntity<?> emergency(
      HttpServletRequest request, @PathVariable String assignmentId, java.io.InputStream input) {
    try {
      var assignment = MutationJson.uuid(assignmentId);
      var admission = authority.admit(request, "REPORT_EMERGENCY", assignment);
      var principal = admission.verify();
      OpsMutationAuthority.current(admission, principal, "REPORT_EMERGENCY", assignment);
      var node = MutationJson.object(MutationJson.read(input), "requestId", "description");
      var requestId = MutationJson.uuid(MutationJson.text(node, "requestId", 36));
      var id =
          emergencies.report(
              admission,
              principal,
              assignment,
              requestId,
              MutationJson.text(node, "description", 2000));
      return response(
          200, Map.of("incidentId", id, "requestId", requestId, "state", "REPORT_RECORDED"));
    } catch (RuntimeException failure) {
      return failure(failure);
    }
  }

  private static ResponseEntity<?> failure(RuntimeException failure) {
    if (failure instanceof IllegalArgumentException)
      return response(400, Map.of("code", "INVALID_OPERATION_REQUEST"));
    if (failure instanceof EmergencyReportService.Conflict
        || failure instanceof AttendanceService.EvidenceConflictException)
      return response(409, Map.of("code", "OPERATION_CONFLICT"));
    // No invented SESSION_INVALID mapping, proof acceptance or resource disclosure.
    return response(503, Map.of("code", "OPS_MUTATION_UNAVAILABLE"));
  }

  private static ResponseEntity<?> response(int code, Object body) {
    return ResponseEntity.status(code).cacheControl(CacheControl.noStore()).body(body);
  }
}
