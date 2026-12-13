package lk.gigzlk.operations.transport;

import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import java.util.*;
import lk.gigzlk.operations.attendance.AttendanceEvidenceCommand;
import lk.gigzlk.operations.scheduling.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class DeferredOpsTests {
  @Autowired JdbcTemplate jdbc;
  @Autowired PlatformTransactionManager manager;
  @Autowired EmergencyReportService reports;
  @Autowired WorkScheduleRepository schedules;
  private UUID fixtureSchedule;

  @AfterEach
  void cleanOwnedAttendanceFixture() {
    if (fixtureSchedule == null) return;
    jdbc.update("DELETE FROM attendance_outbox WHERE schedule_id=?", fixtureSchedule);
    jdbc.update("DELETE FROM attendance_evidence_consumption WHERE schedule_id=?", fixtureSchedule);
    jdbc.update("DELETE FROM schedule_attendance WHERE schedule_id=?", fixtureSchedule);
    jdbc.update("DELETE FROM work_schedule WHERE id=?", fixtureSchedule);
  }

  static class Synthetic implements OpsMutationAuthority.Admission {
    ScheduleVerifiedPrincipal principal =
        new ScheduleVerifiedPrincipal("synthetic", UUID.randomUUID().toString());
    boolean denied = false, disclosure = false;

    public ScheduleVerifiedPrincipal verify() {
      if (denied) throw new AccessDeniedException("revoked");
      return principal;
    }

    public void requireAction(String action, UUID resource) {}

    public void requireDisclosure(String action, UUID resource) {
      if (disclosure) throw new AccessDeniedException("no disclosure");
    }

    public void requireSchedule(
        UUID schedule, String assignment, long revision, WorkSchedule.Status state) {}

    public void requireProof(
        AttendanceEvidenceCommand command, String assignment, boolean recovery) {}
  }

  @Test
  void incidentRetriesAreStableAndConflictsDoNotReplaceTheOriginal() {
    var a = new Synthetic();
    var assignment = UUID.randomUUID();
    var key = UUID.randomUUID();
    var id = reports.report(a, a.principal, assignment, key, "Fixture self-report");
    assertEquals(id, reports.report(a, a.principal, assignment, key, "Fixture self-report"));
    assertThrows(
        EmergencyReportService.Conflict.class,
        () -> reports.report(a, a.principal, assignment, key, "Changed"));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT count(*) FROM emergency_report_outbox WHERE incident_id=?", Integer.class, id));
  }

  @Test
  void disclosureDenialPreservesCommittedIncidentAndEvent() {
    var a = new Synthetic();
    var assignment = UUID.randomUUID();
    var key = UUID.randomUUID();
    a.disclosure = true;
    assertThrows(
        AccessDeniedException.class,
        () -> reports.report(a, a.principal, assignment, key, "Fixture"));
    a.disclosure = false;
    var id = reports.report(a, a.principal, assignment, key, "Fixture");
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT count(*) FROM emergency_report_outbox WHERE incident_id=?", Integer.class, id));
    assertThrows(
        RuntimeException.class,
        () -> jdbc.update("DELETE FROM emergency_incident_report WHERE id=?", id));
  }

  @Test
  void identitySubstitutionBeforeMutationWritesNothing() {
    var a = new Synthetic();
    var admitted = a.principal;
    a.principal = new ScheduleVerifiedPrincipal("replacement", admitted.accountIdentity());
    var key = UUID.randomUUID();
    assertThrows(
        AccessDeniedException.class,
        () -> reports.report(a, admitted, UUID.randomUUID(), key, "Fixture"));
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT count(*) FROM emergency_incident_report WHERE request_id=?",
            Integer.class,
            key));
  }

  @Test
  void concurrentIncidentRetriesCommitOnlyOneReport() throws Exception {
    var a = new Synthetic();
    var assignment = UUID.randomUUID();
    var key = UUID.randomUUID();
    try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
      var first =
          executor.submit(() -> reports.report(a, a.principal, assignment, key, "Concurrent"));
      var second =
          executor.submit(() -> reports.report(a, a.principal, assignment, key, "Concurrent"));
      assertEquals(first.get(), second.get());
    }
  }

  @Test
  void attendanceHttpUsesPinnedPrincipalEvidenceAndOriginalRecovery() {
    var a = new Synthetic();
    var assignment = UUID.randomUUID();
    var schedule =
        schedules.saveAndFlush(
            lk.gigzlk.operations.scheduling.SyntheticSchedules.create(
                assignment.toString(),
                Instant.parse("2026-12-12T01:00:00Z"),
                Instant.parse("2026-12-12T02:00:00Z"),
                "Asia/Colombo",
                Instant.parse("2026-12-11T01:00:00Z")));
    fixtureSchedule = schedule.getId();
    var factory =
        new OpsMutationAuthority() {
          public Admission admit(
              jakarta.servlet.http.HttpServletRequest r, String action, UUID resource) {
            return a;
          }
        };
    var controller = new OpsMutationController(factory, jdbc, manager, reports);
    var proof = UUID.randomUUID();
    var raw =
        ("{\"scheduleVersion\":\"0\",\"issuer\":\"synthetic\",\"proofId\":\""
                + proof
                + "\",\"payloadDigest\":\""
                + "a".repeat(64)
                + "\"}")
            .getBytes(java.nio.charset.StandardCharsets.UTF_8);
    assertEquals(
        200,
        controller
            .attendance(null, schedule.getId().toString(), "check-in", raw)
            .getStatusCode()
            .value());
    assertEquals(
        200,
        controller
            .attendance(null, schedule.getId().toString(), "check-in", raw)
            .getStatusCode()
            .value());
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT count(*) FROM schedule_attendance WHERE schedule_id=?",
            Integer.class,
            schedule.getId()));
    assertEquals(
        503,
        new OpsMutationController(new OpsMutationAuthority(), jdbc, manager, reports)
            .attendance(null, schedule.getId().toString(), "check-out", raw)
            .getStatusCode()
            .value());
  }

  @Test
  void strictJsonRejectsDuplicateUnknownFieldsAndInvalidProofReferences() {
    assertThrows(
        IllegalArgumentException.class,
        () -> MutationJson.object("{\"requestId\":1,\"requestId\":2}".getBytes(), "requestId"));
    assertThrows(
        IllegalArgumentException.class,
        () -> MutationJson.object("{\"requestId\":1,\"actor\":2}".getBytes(), "requestId"));
    assertThrows(IllegalArgumentException.class, () -> MutationJson.uuid("untrusted"));
  }
}
