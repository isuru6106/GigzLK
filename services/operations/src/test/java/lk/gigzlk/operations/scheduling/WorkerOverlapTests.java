package lk.gigzlk.operations.scheduling;

import static org.junit.jupiter.api.Assertions.*;

import jakarta.persistence.EntityManager;
import java.sql.Connection;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

@SpringBootTest
@ActiveProfiles("test")
class WorkerOverlapTests {
  @Autowired JdbcTemplate jdbc;
  @Autowired WorkScheduleRepository schedules;
  @Autowired PlatformTransactionManager manager;
  @Autowired EntityManager entities;
  @Autowired DataSource dataSource;
  static final Instant START = Instant.parse("2027-01-01T10:00:00Z"), END = START.plusSeconds(7200);

  private ScheduleWorkerAuthority source(UUID worker) {
    return new ScheduleWorkerAuthority() {
      @Override
      public UUID worker(String assignment) {
        return worker;
      }
    };
  }

  private ScheduleCreationService creator(UUID worker) {
    return new ScheduleCreationService(schedules, jdbc, manager, source(worker));
  }

  private CreateScheduleCommand command(String assignment, Instant start, Instant end) {
    return new CreateScheduleCommand("synthetic", UUID.randomUUID(), assignment, start, end, "UTC");
  }

  private WorkSchedule seed(UUID worker, Instant start, Instant end) {
    return schedules.saveAndFlush(
        WorkSchedule.createBound(
            UUID.randomUUID().toString(), start, end, "UTC", Instant.now(), worker));
  }

  private void noOverlaps(UUID worker) {
    assertEquals(
        0L,
        jdbc.queryForObject(
            """
            SELECT count(*) FROM worker_interval_claim a JOIN worker_interval_claim b ON a.id<b.id
            WHERE a.worker_id=? AND a.worker_id=b.worker_id AND a.active AND b.active
            AND a.starts_at<b.ends_at AND a.ends_at>b.starts_at
            """,
            Long.class,
            worker));
  }

  private void race(Callable<?> first, Callable<?> second) throws Exception {
    var ready = new CountDownLatch(2);
    var go = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      Callable<Boolean> a =
          () -> {
            ready.countDown();
            assertTrue(go.await(5, TimeUnit.SECONDS));
            try {
              first.call();
              return true;
            } catch (WorkerIntervals.Overlap
                | org.springframework.dao.DataIntegrityViolationException e) {
              return false;
            }
          };
      Callable<Boolean> b =
          () -> {
            ready.countDown();
            assertTrue(go.await(5, TimeUnit.SECONDS));
            try {
              second.call();
              return true;
            } catch (WorkerIntervals.Overlap
                | org.springframework.dao.DataIntegrityViolationException e) {
              return false;
            }
          };
      var one = pool.submit(a);
      var two = pool.submit(b);
      assertTrue(ready.await(5, TimeUnit.SECONDS));
      go.countDown();
      assertNotEquals(one.get(15, TimeUnit.SECONDS), two.get(15, TimeUnit.SECONDS));
    }
  }

  @Test
  void competingAssignmentsForSameWorkerHaveOnlyOneActiveInterval() throws Exception {
    UUID w = UUID.randomUUID();
    var create = creator(w);
    race(
        () -> create.create(command(UUID.randomUUID().toString(), START, END)),
        () -> create.create(command(UUID.randomUUID().toString(), START, END)));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM worker_interval_claim WHERE worker_id=? AND active",
            Long.class,
            w));
    noOverlaps(w);
  }

  @Test
  void adjacentIntervalsAllowedAndCancelledAndReleasedRowsDoNotBlock() {
    UUID w = UUID.randomUUID();
    var create = creator(w);
    var first = seed(w, START, END);
    assertNotNull(create.create(command(UUID.randomUUID().toString(), END, END.plusSeconds(3600))));
    assertThrows(
        WorkerIntervals.Overlap.class,
        () ->
            create.create(
                command(UUID.randomUUID().toString(), END.minusSeconds(1), END.plusSeconds(3600))));
    jdbc.update("UPDATE work_schedule SET status='CANCELLED' WHERE id=?", first.getId());
    UUID replacement = create.create(command(UUID.randomUUID().toString(), START, END));
    jdbc.update("UPDATE work_schedule SET status='RELEASED' WHERE id=?", replacement);
    assertNotNull(create.create(command(UUID.randomUUID().toString(), START, END)));
    noOverlaps(w);
  }

  @Test
  void differentWorkersMayWorkSameInterval() {
    assertNotNull(
        creator(UUID.randomUUID()).create(command(UUID.randomUUID().toString(), START, END)));
    assertNotNull(
        creator(UUID.randomUUID()).create(command(UUID.randomUUID().toString(), START, END)));
  }

  @Test
  void competingAssignmentBindingsCannotChangeTheWorkerForOneAssignment() throws Exception {
    UUID first = UUID.randomUUID(), second = UUID.randomUUID();
    String assignment = UUID.randomUUID().toString();
    race(
        () -> creator(first).create(command(assignment, START, END)),
        () -> creator(second).create(command(assignment, START, END)));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE assignment_id=?", Long.class, assignment));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT count(*) FROM schedule_assignment_worker_binding WHERE assignment_id=?",
            Long.class,
            assignment));
  }

  @Test
  void rescheduleAndCreateSerializeAcrossDifferentAssignments() throws Exception {
    UUID w = UUID.randomUUID();
    var old = seed(w, END.plusSeconds(3600), END.plusSeconds(7200));
    var reschedule = new ScheduleReschedulingService(entities, jdbc, manager, source(w));
    var cmd =
        new RescheduleScheduleCommand(
            "synthetic", UUID.randomUUID(), old.getId(), 0, START, END, "UTC");
    race(
        () -> reschedule.reschedule(cmd, () -> {}, assignment -> {}),
        () -> creator(w).create(command(UUID.randomUUID().toString(), START, END)));
    noOverlaps(w);
  }

  @Test
  void competingReschedulesSerializeAcrossDifferentRows() throws Exception {
    UUID w = UUID.randomUUID();
    var one = seed(w, START.minusSeconds(7200), START.minusSeconds(3600));
    var two = seed(w, END.plusSeconds(3600), END.plusSeconds(7200));
    var service = new ScheduleReschedulingService(entities, jdbc, manager, source(w));
    race(
        () ->
            service.reschedule(
                new RescheduleScheduleCommand(
                    "synthetic", UUID.randomUUID(), one.getId(), 0, START, END, "UTC"),
                () -> {},
                a -> {}),
        () ->
            service.reschedule(
                new RescheduleScheduleCommand(
                    "synthetic", UUID.randomUUID(), two.getId(), 0, START, END, "UTC"),
                () -> {},
                a -> {}));
    noOverlaps(w);
  }

  private void awaitWorkerWait() throws Exception {
    for (int i = 0; i < 150; i++) {
      Long count =
          jdbc.queryForObject(
              "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE"
                  + " '%pg_advisory_xact_lock%'",
              Long.class);
      if (count > 0) return;
      Thread.sleep(20);
    }
    fail("No worker lock waiter observed");
  }

  @Test
  void authorityRevokedDuringWorkerLockWaitPreventsInsert() throws Exception {
    UUID w = UUID.randomUUID();
    AtomicBoolean allowed = new AtomicBoolean(true);
    var command = command(UUID.randomUUID().toString(), START, END);
    try (Connection blocker = dataSource.getConnection();
        var pool = Executors.newSingleThreadExecutor()) {
      blocker.setAutoCommit(false);
      try (var statement =
          blocker.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?,0))")) {
        statement.setString(1, "worker-interval:" + w);
        statement.execute();
      }
      var future =
          pool.submit(
              () ->
                  creator(w)
                      .create(
                          command,
                          () -> {
                            if (!allowed.get()) throw new AccessDeniedException("revoked");
                          },
                          () -> {}));
      try {
        awaitWorkerWait();
        allowed.set(false);
      } finally {
        blocker.rollback();
      }
      assertInstanceOf(
          AccessDeniedException.class,
          assertThrows(ExecutionException.class, () -> future.get(10, TimeUnit.SECONDS))
              .getCause());
    }
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE assignment_id=?",
            Long.class,
            command.assignmentId()));
  }

  @Test
  void workerBindingChangesDuringLockWaitAreRejected() throws Exception {
    UUID w = UUID.randomUUID();
    AtomicBoolean changed = new AtomicBoolean();
    var port =
        new ScheduleWorkerAuthority() {
          @Override
          public UUID worker(String a) {
            return changed.get() ? UUID.randomUUID() : w;
          }
        };
    var create = new ScheduleCreationService(schedules, jdbc, manager, port);
    var c = command(UUID.randomUUID().toString(), START, END);
    try (Connection blocker = dataSource.getConnection();
        var pool = Executors.newSingleThreadExecutor()) {
      blocker.setAutoCommit(false);
      try (var st =
          blocker.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?,0))")) {
        st.setString(1, "worker-interval:" + w);
        st.execute();
      }
      var f = pool.submit(() -> create.create(c));
      try {
        awaitWorkerWait();
        changed.set(true);
      } finally {
        blocker.rollback();
      }
      assertInstanceOf(
          AccessDeniedException.class,
          assertThrows(ExecutionException.class, () -> f.get(10, TimeUnit.SECONDS)).getCause());
    }
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM work_schedule WHERE assignment_id=?",
            Long.class,
            c.assignmentId()));
  }

  @Test
  void reschedulingAuthorityRevokedDuringWorkerWaitRollsBackRowAndRetryRecord() throws Exception {
    UUID w = UUID.randomUUID();
    var schedule = seed(w, END.plusSeconds(3600), END.plusSeconds(7200));
    var command =
        new RescheduleScheduleCommand(
            "synthetic", UUID.randomUUID(), schedule.getId(), 0, START, END, "UTC");
    AtomicBoolean allowed = new AtomicBoolean(true);
    var service = new ScheduleReschedulingService(entities, jdbc, manager, source(w));
    try (Connection blocker = dataSource.getConnection();
        var pool = Executors.newSingleThreadExecutor()) {
      blocker.setAutoCommit(false);
      try (var st =
          blocker.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?,0))")) {
        st.setString(1, "worker-interval:" + w);
        st.execute();
      }
      var result =
          pool.submit(
              () ->
                  service.reschedule(
                      command,
                      () -> {
                        if (!allowed.get()) throw new AccessDeniedException("revoked");
                      },
                      a -> {}));
      try {
        awaitWorkerWait();
        allowed.set(false);
      } finally {
        blocker.rollback();
      }
      assertInstanceOf(
          AccessDeniedException.class,
          assertThrows(ExecutionException.class, () -> result.get(10, TimeUnit.SECONDS))
              .getCause());
    }
    assertEquals(
        schedule.getStartsAt(), schedules.findById(schedule.getId()).orElseThrow().getStartsAt());
    assertEquals(
        0L,
        jdbc.queryForObject(
            "SELECT count(*) FROM schedule_rescheduling_request WHERE request_id=?",
            Long.class,
            command.requestId()));
  }

  @Test
  void databaseRejectsOverlapEvenWhenApplicationChecksAreBypassed() {
    UUID w = UUID.randomUUID();
    seed(w, START, END);
    assertThrows(
        org.springframework.dao.DataIntegrityViolationException.class,
        () ->
            jdbc.update(
                """
                INSERT INTO work_schedule(id,assignment_id,worker_id,starts_at,ends_at,time_zone,status,created_at,updated_at)
                VALUES(?,?,?, ?,?,'UTC','SCHEDULED',now(),now())
                """,
                UUID.randomUUID(),
                UUID.randomUUID().toString(),
                w,
                Timestamp.from(START),
                Timestamp.from(END)));
    noOverlaps(w);
  }

  @Test
  void runtimeWorkerAuthorityCannotInventAnIdentity() {
    assertThrows(
        AccessDeniedException.class,
        () -> new ScheduleWorkerAuthority().worker(UUID.randomUUID().toString()));
    var denied =
        new ScheduleCreationService(schedules, jdbc, manager, new ScheduleWorkerAuthority());
    assertThrows(
        AccessDeniedException.class,
        () -> denied.create(command(UUID.randomUUID().toString(), START, END)));
  }
}
