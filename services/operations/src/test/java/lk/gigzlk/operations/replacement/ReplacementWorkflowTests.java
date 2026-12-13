package lk.gigzlk.operations.replacement;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.Connection;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import javax.sql.DataSource;
import lk.gigzlk.operations.scheduling.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

@SpringBootTest
@ActiveProfiles("test")
class ReplacementWorkflowTests {
  @Autowired JdbcTemplate jdbc;
  @Autowired WorkScheduleRepository schedules;
  @Autowired PlatformTransactionManager manager;
  @Autowired ReplacementAuthority runtimeAuthority;
  @Autowired DataSource dataSource;

  static class Authority implements ReplacementAuthority.Admission {
    ScheduleVerifiedPrincipal principal =
        new ScheduleVerifiedPrincipal("urn:test:replacement", UUID.randomUUID().toString());
    ReplacementAuthority.Incident evidence;
    volatile boolean denied, disclosureDenied;
    java.util.function.Consumer<String> onAction = action -> {};

    public ScheduleVerifiedPrincipal verify() {
      if (denied) throw new AccessDeniedException("revoked");
      return principal;
    }

    public void requireAction(String action, UUID resource) {
      onAction.accept(action);
    }

    public void requireDisclosure(String action, UUID resource) {
      if (disclosureDenied) throw new AccessDeniedException("disclosure denied");
    }

    public ReplacementAuthority.Incident incident(UUID incident, UUID assignment) {
      return evidence;
    }

    public void requireHandoff(
        ReplacementTransport.Handoff work,
        ReplacementTransport.HandoffReceipt receipt,
        ReplacementAuthority.Original original) {}

    public void requireCandidate(UUID w, UUID c, Instant expiry) {}

    public void requireWorkflow(UUID w, UUID a, String state) {}
  }

  static class Transport extends ReplacementTransport {
    int offerSubmits, offerLookups, handoffSubmits, handoffLookups;
    boolean loseOffer, loseHandoff, missing, badBinding, finalReject, contradictory;
    String outcome = "CONFIRMED";
    final UUID assignment = UUID.randomUUID(), applicationOffer = UUID.randomUUID();

    public OfferReceipt submitOffer(Offer work) {
      offerSubmits++;
      if (loseOffer) throw new Unavailable();
      return new OfferReceipt(work, applicationOffer);
    }

    public OfferReceipt lookupOffer(Offer work) {
      offerLookups++;
      return missing ? null : new OfferReceipt(work, applicationOffer);
    }

    public HandoffReceipt submitHandoff(Handoff work) {
      handoffSubmits++;
      if (loseHandoff) throw new Unavailable();
      return receipt(work);
    }

    public HandoffReceipt lookupHandoff(Handoff work) {
      handoffLookups++;
      return missing ? null : receipt(work);
    }

    private HandoffReceipt receipt(Handoff work) {
      return new HandoffReceipt(
          badBinding
              ? new Handoff(
                  UUID.randomUUID(),
                  work.workflowId(),
                  work.originalAssignmentId(),
                  work.applicationOfferId(),
                  work.candidateId(),
                  work.startsAt(),
                  work.endsAt())
              : work,
          outcome,
          "CONFIRMED".equals(outcome) || contradictory ? assignment : null,
          "CONFIRMED".equals(outcome) || contradictory ? 2 : 0,
          finalReject);
    }
  }

  record Fixture(
      ReplacementService service,
      Authority auth,
      Transport transport,
      UUID assignment,
      UUID incident,
      WorkSchedule schedule) {}

  Fixture fixture() {
    UUID assignment = UUID.randomUUID(), incident = UUID.randomUUID(), worker = UUID.randomUUID();
    Instant
        start = Instant.now().plusSeconds(3600).truncatedTo(java.time.temporal.ChronoUnit.MICROS),
        end = start.plusSeconds(7200);
    var schedule =
        schedules.saveAndFlush(
            WorkSchedule.createBound(
                assignment.toString(), start, end, "UTC", Instant.now(), worker));
    var a = new Authority();
    a.evidence =
        new ReplacementAuthority.Incident(
            incident,
            assignment,
            schedule.getId(),
            worker,
            UUID.randomUUID(),
            1,
            "EMERGENCY",
            start,
            end);
    var transport = new Transport();
    return new Fixture(
        new ReplacementService(jdbc, manager, transport),
        a,
        transport,
        assignment,
        incident,
        schedule);
  }

  ReplacementService.Command trigger(Fixture f, UUID request) {
    return new ReplacementService.Command(
        "TRIGGER", request, f.assignment(), f.incident(), null, null);
  }

  UUID start(Fixture f) {
    return UUID.fromString(
        (String) f.service().mutate(trigger(f, UUID.randomUUID()), f.auth()).get("workflowId"));
  }

  UUID prepare(Fixture f, UUID workflow, UUID worker, Instant expires) {
    return UUID.fromString(
        (String)
            f.service()
                .mutate(
                    new ReplacementService.Command(
                        "OFFER", UUID.randomUUID(), workflow, null, worker, expires),
                    f.auth())
                .get("offerId"));
  }

  UUID offered(Fixture f, UUID workflow, UUID worker) {
    UUID id = prepare(f, workflow, worker, Instant.now().plusSeconds(600));
    f.service().processOffer(id, f.auth());
    return id;
  }

  Authority worker(Fixture f, UUID id) {
    Authority a = new Authority();
    a.evidence = f.auth().evidence;
    a.principal = new ScheduleVerifiedPrincipal("urn:test:replacement", id.toString());
    return a;
  }

  ReplacementService.Command response(String action, UUID offer) {
    return new ReplacementService.Command(action, UUID.randomUUID(), offer, null, null, null);
  }

  UUID accept(Fixture f) {
    UUID workflow = start(f), candidate = UUID.randomUUID();
    UUID offer = offered(f, workflow, candidate);
    f.service().mutate(response("ACCEPT", offer), worker(f, candidate));
    return workflow;
  }

  long active(UUID workflow) {
    return jdbc.queryForObject(
        "SELECT count(*) FROM worker_interval_claim WHERE kind='REPLACEMENT' AND resource_id=? AND"
            + " active",
        Long.class,
        workflow);
  }

  @Test
  void exactTriggerRetryReturnsOriginalAndDuplicateActiveAssignmentIsRejected() {
    var f = fixture();
    var command = trigger(f, UUID.randomUUID());
    var first = f.service().mutate(command, f.auth());
    assertEquals(first, f.service().mutate(command, f.auth()));
    assertThrows(
        org.springframework.dao.DataIntegrityViolationException.class,
        () -> f.service().mutate(trigger(f, UUID.randomUUID()), f.auth()));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_workflow WHERE original_assignment_id=?",
            Long.class,
            f.assignment()));
  }

  @Test
  void rawReportOrWrongEvidenceDoesNotEstablishEligibility() {
    var f = fixture();
    f.auth().evidence =
        new ReplacementAuthority.Incident(
            f.incident(),
            UUID.randomUUID(),
            f.schedule().getId(),
            f.schedule().getWorkerId(),
            UUID.randomUUID(),
            1,
            "NO_SHOW",
            f.schedule().getStartsAt(),
            f.schedule().getEndsAt());
    assertThrows(ReplacementService.Conflict.class, () -> start(f));
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_workflow WHERE original_assignment_id=?",
            Long.class,
            f.assignment()));
  }

  @Test
  void candidateConflictsRejectOfferBeforeDispatch() {
    var f = fixture();
    UUID workflow = start(f), candidate = UUID.randomUUID();
    schedules.saveAndFlush(
        WorkSchedule.createBound(
            UUID.randomUUID().toString(),
            f.schedule().getStartsAt(),
            f.schedule().getEndsAt(),
            "UTC",
            Instant.now(),
            candidate));
    assertThrows(
        WorkerIntervals.Overlap.class,
        () -> prepare(f, workflow, candidate, Instant.now().plusSeconds(60)));
    assertEquals(0, f.transport().offerSubmits);
  }

  @Test
  void dispatchUncertaintyUsesOnlyOriginalOfferLookup() {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = prepare(f, workflow, candidate, Instant.now().plusSeconds(600));
    f.transport().loseOffer = true;
    assertThrows(
        ReplacementTransport.Unavailable.class, () -> f.service().processOffer(offer, f.auth()));
    f.transport().missing = true;
    assertThrows(
        ReplacementService.Conflict.class, () -> f.service().processOffer(offer, f.auth()));
    f.transport().missing = false;
    assertEquals("OFFERED", f.service().processOffer(offer, f.auth()).get("state"));
    assertEquals("OFFERED", f.service().processOffer(offer, f.auth()).get("state"));
    assertEquals(1, f.transport().offerSubmits);
    assertEquals(2, f.transport().offerLookups);
  }

  @Test
  void rejectedAndExpiredOffersDoNotTakeCapacity() throws Exception {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    f.service().mutate(response("REJECT", offer), worker(f, candidate));
    assertEquals(0, active(workflow));
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().mutate(response("ACCEPT", offer), worker(f, candidate)));
    UUID expired = prepare(f, workflow, UUID.randomUUID(), Instant.now().plusMillis(300));
    Thread.sleep(350);
    f.service().mutate(response("EXPIRE", expired), f.auth());
    assertEquals(0, active(workflow));
    assertThrows(
        ReplacementService.Conflict.class,
        () -> prepare(f, workflow, UUID.randomUUID(), Instant.now().minusSeconds(1)));
  }

  @Test
  void onlyFirstValidAcceptanceWinsAndOtherOffersClose() throws Exception {
    var f = fixture();
    UUID workflow = start(f), one = UUID.randomUUID(), two = UUID.randomUUID();
    UUID offer1 = offered(f, workflow, one);
    // Each official Application offer needs its own immutable receipt identity.
    var secondTransport = new Transport();
    var secondService = new ReplacementService(jdbc, manager, secondTransport);
    UUID offer2 = prepare(f, workflow, two, Instant.now().plusSeconds(600));
    secondService.processOffer(offer2, f.auth());
    var ready = new CountDownLatch(2);
    var go = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var a =
          pool.submit(
              () -> {
                ready.countDown();
                go.await();
                try {
                  f.service().mutate(response("ACCEPT", offer1), worker(f, one));
                  return true;
                } catch (ReplacementService.Conflict e) {
                  return false;
                }
              });
      var b =
          pool.submit(
              () -> {
                ready.countDown();
                go.await();
                try {
                  f.service().mutate(response("ACCEPT", offer2), worker(f, two));
                  return true;
                } catch (ReplacementService.Conflict e) {
                  return false;
                }
              });
      assertTrue(ready.await(5, TimeUnit.SECONDS));
      go.countDown();
      assertNotEquals(a.get(15, TimeUnit.SECONDS), b.get(15, TimeUnit.SECONDS));
    }
    assertEquals(1, active(workflow));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_offer WHERE workflow_id=? AND state='ACCEPTED'",
            Long.class,
            workflow));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_offer WHERE workflow_id=? AND state='CLOSED'",
            Long.class,
            workflow));
  }

  @Test
  void candidateBecomingBusyAfterOfferCannotAccept() {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    schedules.saveAndFlush(
        WorkSchedule.createBound(
            UUID.randomUUID().toString(),
            f.schedule().getStartsAt(),
            f.schedule().getEndsAt(),
            "UTC",
            Instant.now(),
            candidate));
    assertThrows(
        WorkerIntervals.Overlap.class,
        () -> f.service().mutate(response("ACCEPT", offer), worker(f, candidate)));
    assertEquals(0, active(workflow));
  }

  @Test
  void anotherWorkerCannotAcceptOrReplayAnOffer() {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().mutate(response("ACCEPT", offer), worker(f, UUID.randomUUID())));
    assertEquals(0, active(workflow));
  }

  @Test
  void lostHandoffResponsePreservesReservationAndOriginalOperationUntilConfirmedLookup() {
    var f = fixture();
    UUID workflow = accept(f);
    f.transport().loseHandoff = true;
    assertThrows(
        ReplacementTransport.Unavailable.class,
        () -> f.service().processHandoff(workflow, f.auth(), false));
    assertEquals(1, active(workflow));
    f.transport().missing = true;
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().processHandoff(workflow, f.auth(), false));
    assertEquals(1, active(workflow));
    f.transport().missing = false;
    var result = f.service().processHandoff(workflow, f.auth(), true);
    assertEquals("CONFIRMED", result.get("state"));
    assertEquals(f.transport().assignment.toString(), result.get("replacementAssignmentId"));
    assertEquals(2L, ((Number) result.get("contractRevision")).longValue());
    assertEquals(0, active(workflow));
    assertEquals(1, f.transport().handoffSubmits);
    assertEquals(2, f.transport().handoffLookups);
    assertEquals(result, f.service().processHandoff(workflow, f.auth(), false));
    assertEquals(1, f.transport().handoffSubmits);
    assertEquals(
        "SCHEDULED",
        jdbc.queryForObject(
            "SELECT status FROM work_schedule WHERE id=?", String.class, f.schedule().getId()));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE assignment_id=?",
            Long.class,
            f.transport().assignment.toString()));
  }

  @Test
  void unboundReceiptOrUnconfirmedRejectionNeverFreesCapacity() {
    var f = fixture();
    UUID workflow = accept(f);
    f.transport().badBinding = true;
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().processHandoff(workflow, f.auth(), false));
    assertEquals(1, active(workflow));
    f.transport().badBinding = false;
    f.transport().outcome = "REJECTED";
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().processHandoff(workflow, f.auth(), true));
    assertEquals(1, active(workflow));
    f.transport().finalReject = true;
    assertEquals("REJECTED", f.service().processHandoff(workflow, f.auth(), true).get("state"));
    assertEquals(0, active(workflow));
  }

  @Test
  void pendingHandoffNeverExpiresWithTheOffer() {
    var f = fixture();
    UUID workflow = accept(f);
    f.transport().outcome = "PENDING";
    assertEquals(
        "HANDOFF_UNCERTAIN", f.service().processHandoff(workflow, f.auth(), false).get("state"));
    assertEquals(1, active(workflow));
    assertEquals(
        "HANDOFF_UNCERTAIN", f.service().processHandoff(workflow, f.auth(), true).get("state"));
    assertEquals(1, active(workflow));
  }

  @Test
  void disclosureDenialRecoversCommittedWorkflowWithSameRequestIdentity() {
    var f = fixture();
    var command = trigger(f, UUID.randomUUID());
    f.auth().disclosureDenied = true;
    assertThrows(AccessDeniedException.class, () -> f.service().mutate(command, f.auth()));
    f.auth().disclosureDenied = false;
    assertEquals("OPEN", f.service().mutate(command, f.auth()).get("state"));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_workflow WHERE original_assignment_id=?",
            Long.class,
            f.assignment()));
  }

  @Test
  void principalSwitchBeforeMutationIsRejectedWithZeroWorkflowWrites() {
    var f = fixture();
    var original = f.auth().principal;
    f.auth().onAction =
        action -> {
          f.auth().principal =
              new ScheduleVerifiedPrincipal(
                  original.serviceIdentity(), UUID.randomUUID().toString());
        };
    assertThrows(AccessDeniedException.class, () -> start(f));
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_workflow WHERE original_assignment_id=?",
            Long.class,
            f.assignment()));
  }

  @Test
  void currentAuthorityRevokedDuringWorkerWaitRollsBackAcceptance() throws Exception {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    var actor = worker(f, candidate);
    try (Connection blocker = dataSource.getConnection();
        var pool = Executors.newSingleThreadExecutor()) {
      blocker.setAutoCommit(false);
      try (var st =
          blocker.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?,0))")) {
        st.setString(1, "worker-interval:" + candidate);
        st.execute();
      }
      var result = pool.submit(() -> f.service().mutate(response("ACCEPT", offer), actor));
      boolean observed = false;
      for (int i = 0; i < 150; i++) {
        if (jdbc.queryForObject(
                "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE"
                    + " '%pg_advisory_xact_lock%'",
                Long.class)
            > 0) {
          observed = true;
          break;
        }
        Thread.sleep(20);
      }
      try {
        assertTrue(observed);
        actor.denied = true;
      } finally {
        blocker.rollback();
      }
      assertInstanceOf(
          AccessDeniedException.class,
          assertThrows(ExecutionException.class, () -> result.get(10, TimeUnit.SECONDS))
              .getCause());
    }
    assertEquals(0, active(workflow));
    assertEquals("OPEN", f.service().lookup(workflow, f.auth()).get("state"));
  }

  @Test
  void defaultRuntimeAuthorityAndTransportAreUnavailable() {
    assertThrows(
        AccessDeniedException.class,
        () -> runtimeAuthority.admit(null, "TRIGGER", UUID.randomUUID()));
    assertThrows(
        ReplacementTransport.Unavailable.class, () -> new ReplacementTransport().submitOffer(null));
    assertThrows(
        ReplacementTransport.Unavailable.class,
        () -> new ReplacementTransport().submitHandoff(null));
  }

  @Test
  void contradictoryFinalRejectionDoesNotReleaseAReservedWorker() {
    var f = fixture();
    UUID workflow = accept(f);
    f.transport().outcome = "REJECTED";
    f.transport().finalReject = true;
    f.transport().contradictory = true;
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().processHandoff(workflow, f.auth(), false));
    assertEquals(1, active(workflow));
    assertEquals("HANDOFF_UNCERTAIN", f.service().lookup(workflow, f.auth()).get("state"));
  }

  @Test
  void resultCommitFailureAfterRemoteConfirmationRecoversWithoutAnotherSubmission() {
    var f = fixture();
    UUID workflow = accept(f);
    jdbc.execute(
        "ALTER TABLE replacement_outbox ADD CONSTRAINT replacement_result_failure"
            + " CHECK(workflow_id<>'"
            + workflow
            + "'::uuid) NOT VALID");
    try {
      assertThrows(
          org.springframework.dao.DataIntegrityViolationException.class,
          () -> f.service().processHandoff(workflow, f.auth(), false));
    } finally {
      jdbc.execute("ALTER TABLE replacement_outbox DROP CONSTRAINT replacement_result_failure");
    }
    assertEquals(1, active(workflow));
    assertEquals("HANDOFF_UNCERTAIN", f.service().lookup(workflow, f.auth()).get("state"));
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE assignment_id=?",
            Long.class,
            f.transport().assignment.toString()));
    assertEquals("CONFIRMED", f.service().processHandoff(workflow, f.auth(), false).get("state"));
    assertEquals(1, f.transport().handoffSubmits);
    assertEquals(1, f.transport().handoffLookups);
    assertEquals(0, active(workflow));
  }

  @Test
  void cancellingTheOriginalSchedulePreventsNewAcceptanceWithoutTransferringHistory() {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    jdbc.update("UPDATE work_schedule SET status='CANCELLED' WHERE id=?", f.schedule().getId());
    assertThrows(
        ReplacementService.Conflict.class,
        () -> f.service().mutate(response("ACCEPT", offer), worker(f, candidate)));
    assertEquals(0, active(workflow));
    assertEquals(
        "OPEN",
        jdbc.queryForObject(
            "SELECT state FROM replacement_workflow WHERE id=?", String.class, workflow));
  }

  @Test
  void failedOutboxWriteRollsBackAcceptanceReservationAndRetryIdentity() {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    var command = response("ACCEPT", offer);
    var actor = worker(f, candidate);
    jdbc.execute(
        "ALTER TABLE replacement_outbox ADD CONSTRAINT replacement_fixture_failure"
            + " CHECK(workflow_id<>'"
            + workflow
            + "'::uuid) NOT VALID");
    try {
      assertThrows(
          org.springframework.dao.DataIntegrityViolationException.class,
          () -> f.service().mutate(command, actor));
    } finally {
      jdbc.execute("ALTER TABLE replacement_outbox DROP CONSTRAINT replacement_fixture_failure");
    }
    assertEquals(0, active(workflow));
    assertEquals("OPEN", f.service().lookup(workflow, f.auth()).get("state"));
    assertEquals(
        "OFFERED",
        jdbc.queryForObject("SELECT state FROM replacement_offer WHERE id=?", String.class, offer));
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM replacement_operation WHERE request_id=?",
            Long.class,
            command.requestId()));
    assertEquals("HANDOFF_PENDING", f.service().mutate(command, actor).get("state"));
    assertEquals(1, active(workflow));
  }

  @Test
  void scheduleCreationAndReplacementAcceptanceShareTheSameWorkerIntervalLock() throws Exception {
    var f = fixture();
    UUID workflow = start(f),
        candidate = UUID.randomUUID(),
        offer = offered(f, workflow, candidate);
    var source =
        new ScheduleWorkerAuthority() {
          @Override
          public UUID worker(String assignment) {
            return candidate;
          }
        };
    var creation = new ScheduleCreationService(schedules, jdbc, manager, source);
    var command =
        new CreateScheduleCommand(
            "synthetic",
            UUID.randomUUID(),
            UUID.randomUUID().toString(),
            f.schedule().getStartsAt(),
            f.schedule().getEndsAt(),
            "UTC");
    var ready = new CountDownLatch(2);
    var go = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var first =
          pool.submit(
              () -> {
                ready.countDown();
                go.await();
                try {
                  creation.create(command);
                  return true;
                } catch (WorkerIntervals.Overlap e) {
                  return false;
                }
              });
      var second =
          pool.submit(
              () -> {
                ready.countDown();
                go.await();
                try {
                  f.service().mutate(response("ACCEPT", offer), worker(f, candidate));
                  return true;
                } catch (WorkerIntervals.Overlap e) {
                  return false;
                }
              });
      assertTrue(ready.await(5, TimeUnit.SECONDS));
      go.countDown();
      assertNotEquals(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
    }
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM worker_interval_claim WHERE worker_id=? AND active",
            Long.class,
            candidate));
  }
}
