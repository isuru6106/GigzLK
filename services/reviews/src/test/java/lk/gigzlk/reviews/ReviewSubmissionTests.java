package lk.gigzlk.reviews;

import static org.junit.jupiter.api.Assertions.*;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;

@SpringBootTest
class ReviewSubmissionTests {
  @Autowired ReviewSubmissionService service;
  @Autowired JdbcTemplate jdbc;

  static class Synthetic implements ReviewSubmissionAuthority.Admission {
    ReviewSubmissionAuthority.Principal principal =
        new ReviewSubmissionAuthority.Principal("synthetic", UUID.randomUUID());
    // Deliberately fictional 2..7 policy: no production scale is selected.
    ReviewSubmissionAuthority.Policy policy =
        new ReviewSubmissionAuthority.Policy(
            UUID.randomUUID(),
            2,
            UUID.randomUUID(),
            UUID.randomUUID(),
            "synthetic-v1",
            UUID.randomUUID().toString(),
            2,
            7,
            0,
            100);
    boolean disclosure = true;

    public ReviewSubmissionAuthority.Principal verify() {
      return principal;
    }

    public ReviewSubmissionAuthority.Policy requireEligible(UUID id) {
      return policy;
    }

    public void requireDisclosure(UUID id) {
      if (!disclosure) throw new AccessDeniedException("Fixture denial");
    }
  }

  private ReviewSubmissionService.Command command() {
    return new ReviewSubmissionService.Command(
        UUID.randomUUID(), UUID.randomUUID(), 4, "Fixture private review");
  }

  @Test
  void submissionRetriesAreBoundToReviewedTermsAndNeverPublish() {
    var a = new Synthetic();
    var command = command();
    var id = service.submit(a, command);
    assertEquals(id, service.submit(a, command));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT count(*) FROM private_review_outbox WHERE review_id=? AND"
                + " event_type='review.private.recorded'",
            Integer.class,
            id));
    assertThrows(
        ReviewSubmissionService.Conflict.class,
        () ->
            service.submit(
                a,
                new ReviewSubmissionService.Command(
                    command.requestId(), command.assignmentId(), 5, command.text())));
    assertThrows(
        ReviewSubmissionService.Conflict.class,
        () ->
            service.submit(
                a,
                new ReviewSubmissionService.Command(
                    UUID.randomUUID(), command.assignmentId(), 4, command.text())));
  }

  @Test
  void policyMustBeProvidedAndControlsValidation() {
    var a = new Synthetic();
    var command = command();
    assertThrows(
        IllegalArgumentException.class,
        () ->
            service.submit(
                a,
                new ReviewSubmissionService.Command(
                    command.requestId(), command.assignmentId(), 1, "Fixture")));
    var noPolicy =
        new Synthetic() {
          public ReviewSubmissionAuthority.Policy requireEligible(UUID id) {
            throw new AccessDeniedException("Unavailable");
          }
        };
    assertThrows(AccessDeniedException.class, () -> service.submit(noPolicy, command));
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT count(*) FROM private_review_submission WHERE request_id=?",
            Integer.class,
            command.requestId()));
  }

  @Test
  void disclosureDenialDoesNotUndoPrivateCommit() {
    var a = new Synthetic();
    var command = command();
    a.disclosure = false;
    assertThrows(AccessDeniedException.class, () -> service.submit(a, command));
    a.disclosure = true;
    var id = service.submit(a, command);
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT count(*) FROM private_review_submission WHERE id=?", Integer.class, id));
    assertThrows(
        RuntimeException.class,
        () -> jdbc.update("DELETE FROM private_review_submission WHERE id=?", id));
  }

  @Test
  void controllerPinsAdmissionBeforeFirstDomainVerification() {
    var a = new Synthetic();
    var calls = new java.util.concurrent.atomic.AtomicInteger();
    var factory =
        new ReviewSubmissionAuthority() {
          public Admission admit(jakarta.servlet.http.HttpServletRequest r, UUID assignment) {
            return new Admission() {
              public Principal verify() {
                return calls.incrementAndGet() > 1
                    ? new Principal("substituted", UUID.randomUUID())
                    : a.principal;
              }

              public Policy requireEligible(UUID assignment) {
                return a.policy;
              }

              public void requireDisclosure(UUID assignment) {}
            };
          }
        };
    var command = command();
    var body =
        ("{\"requestId\":\"" + command.requestId() + "\",\"rating\":4,\"text\":\"Fixture\"}")
            .getBytes();
    assertEquals(
        503,
        new ReviewSubmissionController(factory, service)
            .submit(null, command.assignmentId().toString(), body)
            .getStatusCode()
            .value());
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT count(*) FROM private_review_submission WHERE request_id=?",
            Integer.class,
            command.requestId()));
  }

  @Test
  void runtimePolicyRemainsUnavailable() {
    assertThrows(
        AccessDeniedException.class,
        () -> new ReviewSubmissionAuthority().admit(null, UUID.randomUUID()));
  }

  @Test
  void concurrentIdenticalSubmissionsKeepOnePrivateReviewAndEvent() throws Exception {
    var a = new Synthetic();
    var command = command();
    try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
      var first = executor.submit(() -> service.submit(a, command));
      var second = executor.submit(() -> service.submit(a, command));
      assertEquals(first.get(), second.get());
    }
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT count(*) FROM private_review_submission WHERE request_id=?",
            Integer.class,
            command.requestId()));
  }

  @Test
  void authorizationLossDuringRecordingRollsBackReviewAndItsEvent() {
    var command = command();
    var a =
        new Synthetic() {
          public ReviewSubmissionAuthority.Policy requireEligible(UUID assignment) {
            if (jdbc.queryForObject(
                    "SELECT count(*) FROM private_review_submission WHERE request_id=?",
                    Integer.class,
                    command.requestId())
                > 0)
              throw new AccessDeniedException("Synthetic eligibility revoked while recording");
            return policy;
          }
        };
    assertThrows(AccessDeniedException.class, () -> service.submit(a, command));
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT count(*) FROM private_review_submission WHERE request_id=?",
            Integer.class,
            command.requestId()));
  }
}
