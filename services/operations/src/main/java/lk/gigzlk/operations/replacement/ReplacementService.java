package lk.gigzlk.operations.replacement;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.*;
import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import lk.gigzlk.operations.scheduling.WorkerIntervals;
import lk.gigzlk.operations.transport.OpsMutationAuthority;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

@Service
public class ReplacementService {
  public record Command(
      String action,
      UUID requestId,
      UUID resourceId,
      UUID incidentId,
      UUID candidateId,
      Instant expiresAt) {
    public Command {
      Objects.requireNonNull(action);
      Objects.requireNonNull(requestId);
      Objects.requireNonNull(resourceId);
    }
  }

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;
  private final ReplacementTransport transport;
  private static final JsonMapper JSON = JsonMapper.builder().build();

  public ReplacementService(
      JdbcTemplate jdbc, PlatformTransactionManager manager, ReplacementTransport transport) {
    this.jdbc = jdbc;
    this.transport = transport;
    tx = new TransactionTemplate(manager);
    tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    tx.setTimeout(20);
  }

  private Instant now() {
    return jdbc.queryForObject("SELECT clock_timestamp()", OffsetDateTime.class).toInstant();
  }

  private void lock(String key) {
    jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", rows -> {}, key);
  }

  private void current(ReplacementAuthority.Admission a, ScheduleVerifiedPrincipal p, Command c) {
    OpsMutationAuthority.current(a, p, c.action(), c.resourceId());
  }

  private Map<String, Object> workflow(UUID id) {
    var rows = jdbc.queryForList("SELECT * FROM replacement_workflow WHERE id=? FOR UPDATE", id);
    if (rows.isEmpty()) throw new Conflict();
    return rows.getFirst();
  }

  private Map<String, Object> offer(UUID id) {
    var rows = jdbc.queryForList("SELECT * FROM replacement_offer WHERE id=?", id);
    if (rows.isEmpty()) throw new Conflict();
    return rows.getFirst();
  }

  private static Instant time(Map<String, Object> row, String key) {
    Object v = row.get(key);
    return v instanceof Timestamp t ? t.toInstant() : ((OffsetDateTime) v).toInstant();
  }

  private void policy(
      ReplacementAuthority.Admission a,
      ScheduleVerifiedPrincipal p,
      Command c,
      Map<String, Object> w) {
    var rows =
        jdbc.queryForList("SELECT * FROM work_schedule WHERE id=? FOR SHARE", w.get("schedule_id"));
    current(a, p, c);
    if (rows.isEmpty()) throw new Conflict();
    var source = rows.getFirst();
    if ("OPEN".equals(w.get("state"))
        && (!"SCHEDULED".equals(source.get("status"))
            || !w.get("original_assignment_id").toString().equals(source.get("assignment_id"))
            || !w.get("original_worker_id").equals(source.get("worker_id"))
            || !time(w, "starts_at").equals(time(source, "starts_at"))
            || !time(w, "ends_at").equals(time(source, "ends_at")))) throw new Conflict();
    w.put(
        "original_context",
        new ReplacementAuthority.Original(
            (String) source.get("assignment_id"),
            (UUID) source.get("worker_id"),
            time(source, "starts_at"),
            time(source, "ends_at"),
            (String) source.get("status"),
            ((Number) source.get("version")).longValue()));
    a.requireWorkflow(
        (UUID) w.get("id"), (UUID) w.get("original_assignment_id"), (String) w.get("state"));
    current(a, p, c);
  }

  private Map<String, Object> view(Map<String, Object> w) {
    var r = new LinkedHashMap<String, Object>();
    r.put("workflowId", w.get("id").toString());
    r.put("originalAssignmentId", w.get("original_assignment_id").toString());
    r.put("state", w.get("state"));
    r.put(
        "replacementAssignmentId",
        w.get("replacement_assignment_id") == null
            ? null
            : w.get("replacement_assignment_id").toString());
    r.put("contractRevision", w.get("contract_revision"));
    return r;
  }

  private void event(UUID workflow, String type, Map<String, Object> data) {
    jdbc.update(
        "INSERT INTO replacement_outbox(id,workflow_id,event_type,data) VALUES(?,?,?,?::jsonb)",
        UUID.randomUUID(),
        workflow,
        type,
        JSON.writeValueAsString(data));
  }

  public Map<String, Object> mutate(Command c, ReplacementAuthority.Admission a) {
    var p = Objects.requireNonNull(a.verify());
    current(a, p, c);
    if (!Set.of("TRIGGER", "OFFER", "ACCEPT", "REJECT", "EXPIRE").contains(c.action()))
      throw new IllegalArgumentException();
    Map<String, Object> result =
        Objects.requireNonNull(
            tx.execute(
                status -> {
                  lock("replacement-operation:" + p.callerScope() + ":" + c.requestId());
                  current(a, p, c);
                  var old =
                      jdbc.queryForList(
                          "SELECT binding,result::text AS result FROM replacement_operation WHERE"
                              + " caller_scope=? AND request_id=?",
                          p.callerScope(),
                          c.requestId());
                  if (!old.isEmpty()) {
                    if (!old.getFirst().get("binding").equals(c.toString())) throw new Conflict();
                    @SuppressWarnings("unchecked")
                    Map<String, Object> saved =
                        JSON.readValue((String) old.getFirst().get("result"), Map.class);
                    var savedWorkflow = workflow(UUID.fromString((String) saved.get("workflowId")));
                    current(a, p, c);
                    policy(a, p, c, savedWorkflow);
                    return saved;
                  }
                  Map<String, Object> r;
                  if (c.action().equals("TRIGGER")) r = trigger(c, a, p);
                  else {
                    Map<String, Object> o =
                        c.action().equals("OFFER") ? null : offer(c.resourceId());
                    UUID wid = o == null ? c.resourceId() : (UUID) o.get("workflow_id");
                    var w = workflow(wid);
                    current(a, p, c);
                    policy(a, p, c, w);
                    if (c.action().equals("OFFER")) r = createOffer(c, a, p, w);
                    else r = respond(c, a, p, w, offer(c.resourceId()));
                  }
                  jdbc.update(
                      "INSERT INTO replacement_operation(caller_scope,request_id,binding,result)"
                          + " VALUES(?,?,?,?::jsonb)",
                      p.callerScope(),
                      c.requestId(),
                      c.toString(),
                      JSON.writeValueAsString(r));
                  return r;
                }));
    current(a, p, c);
    a.requireDisclosure(c.action(), c.resourceId());
    current(a, p, c);
    return result;
  }

  private Map<String, Object> trigger(
      Command c, ReplacementAuthority.Admission a, ScheduleVerifiedPrincipal p) {
    Objects.requireNonNull(c.incidentId());
    lock("replacement-assignment:" + c.resourceId());
    current(a, p, c);
    var evidence = a.incident(c.incidentId(), c.resourceId());
    if (!evidence.incidentId().equals(c.incidentId())
        || !evidence.assignmentId().equals(c.resourceId())) throw new Conflict();
    var schedules =
        jdbc.queryForList(
            "SELECT * FROM work_schedule WHERE id=? FOR UPDATE", evidence.scheduleId());
    current(a, p, c);
    if (schedules.isEmpty()) throw new Conflict();
    var s = schedules.getFirst();
    if (!c.resourceId().toString().equals(s.get("assignment_id"))
        || !evidence.workerId().equals(s.get("worker_id"))
        || !"SCHEDULED".equals(s.get("status"))
        || !evidence.startsAt().equals(time(s, "starts_at"))
        || !evidence.endsAt().equals(time(s, "ends_at"))) throw new Conflict();
    if (!evidence.equals(a.incident(c.incidentId(), c.resourceId()))) throw new Conflict();
    UUID id = UUID.randomUUID();
    a.requireWorkflow(id, c.resourceId(), "OPEN");
    current(a, p, c);
    jdbc.update(
        """
        INSERT INTO replacement_workflow(id,incident_id,original_assignment_id,schedule_id,original_worker_id,evidence_id,evidence_revision,reason,starts_at,ends_at,state,handoff_operation_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,'OPEN',?)
        """,
        id,
        c.incidentId(),
        c.resourceId(),
        evidence.scheduleId(),
        evidence.workerId(),
        evidence.evidenceId(),
        evidence.evidenceRevision(),
        evidence.reason(),
        Timestamp.from(evidence.startsAt()),
        Timestamp.from(evidence.endsAt()),
        UUID.randomUUID());
    var r = view(workflow(id));
    event(id, "replacement.requested", r);
    return r;
  }

  private Map<String, Object> createOffer(
      Command c,
      ReplacementAuthority.Admission a,
      ScheduleVerifiedPrincipal p,
      Map<String, Object> w) {
    if (!"OPEN".equals(w.get("state")) || c.candidateId() == null || c.expiresAt() == null)
      throw new Conflict();
    WorkerIntervals.lock(jdbc, c.candidateId());
    current(a, p, c);
    policy(a, p, c, w);
    a.requireCandidate((UUID) w.get("id"), c.candidateId(), c.expiresAt());
    current(a, p, c);
    if (!c.expiresAt().isAfter(now()) || c.expiresAt().isAfter(time(w, "ends_at")))
      throw new Conflict();
    WorkerIntervals.requireAvailable(
        jdbc, c.candidateId(), time(w, "starts_at"), time(w, "ends_at"), null);
    UUID id = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO replacement_offer(id,workflow_id,candidate_id,expires_at,state)"
            + " VALUES(?,?,?,?,'PREPARED')",
        id,
        w.get("id"),
        c.candidateId(),
        Timestamp.from(c.expiresAt()));
    var r =
        Map.<String, Object>of(
            "workflowId", w.get("id").toString(), "offerId", id.toString(), "state", "PREPARED");
    event((UUID) w.get("id"), "replacement.offer.prepared", r);
    return r;
  }

  private Map<String, Object> respond(
      Command c,
      ReplacementAuthority.Admission a,
      ScheduleVerifiedPrincipal p,
      Map<String, Object> w,
      Map<String, Object> o) {
    if (!"OPEN".equals(w.get("state"))) throw new Conflict();
    UUID candidate = (UUID) o.get("candidate_id");
    if (!c.action().equals("EXPIRE") && !p.accountIdentity().equals(candidate.toString()))
      throw new Conflict();
    String state = (String) o.get("state");
    if (!Set.of("PREPARED", "DISPATCH_UNCERTAIN", "OFFERED").contains(state)) throw new Conflict();
    if (c.action().equals("EXPIRE")) {
      if (time(o, "expires_at").isAfter(now())) throw new Conflict();
      jdbc.update("UPDATE replacement_offer SET state='EXPIRED' WHERE id=?", o.get("id"));
    } else if (c.action().equals("REJECT"))
      jdbc.update("UPDATE replacement_offer SET state='REJECTED' WHERE id=?", o.get("id"));
    else {
      WorkerIntervals.lock(jdbc, candidate);
      current(a, p, c);
      policy(a, p, c, w);
      a.requireCandidate((UUID) w.get("id"), candidate, time(o, "expires_at"));
      current(a, p, c);
      if (!"OFFERED".equals(state) || !time(o, "expires_at").isAfter(now())) throw new Conflict();
      WorkerIntervals.requireAvailable(
          jdbc, candidate, time(w, "starts_at"), time(w, "ends_at"), null);
      jdbc.update(
          "INSERT INTO"
              + " worker_interval_claim(id,kind,resource_id,worker_id,starts_at,ends_at,active)"
              + " VALUES(?,'REPLACEMENT',?,?,?,?,true)",
          w.get("id"),
          w.get("id"),
          candidate,
          Timestamp.from(time(w, "starts_at")),
          Timestamp.from(time(w, "ends_at")));
      jdbc.update("UPDATE replacement_offer SET state='ACCEPTED' WHERE id=?", o.get("id"));
      jdbc.update(
          "UPDATE replacement_offer SET state='CLOSED' WHERE workflow_id=? AND id<>? AND state IN"
              + " ('PREPARED','DISPATCH_UNCERTAIN','OFFERED')",
          w.get("id"),
          o.get("id"));
      jdbc.update(
          "UPDATE replacement_workflow SET state='HANDOFF_PENDING',selected_offer_id=? WHERE id=?",
          o.get("id"),
          w.get("id"));
    }
    var r =
        Map.<String, Object>of(
            "workflowId",
            w.get("id").toString(),
            "offerId",
            o.get("id").toString(),
            "state",
            c.action().equals("ACCEPT")
                ? "HANDOFF_PENDING"
                : c.action().equals("EXPIRE") ? "EXPIRED" : "REJECTED");
    event((UUID) w.get("id"), "replacement.offer." + c.action().toLowerCase(Locale.ROOT), r);
    return r;
  }

  private ReplacementTransport.Offer offerWork(Map<String, Object> o, Map<String, Object> w) {
    return new ReplacementTransport.Offer(
        (UUID) o.get("id"),
        (UUID) w.get("id"),
        (UUID) w.get("original_assignment_id"),
        (UUID) o.get("candidate_id"),
        time(w, "starts_at"),
        time(w, "ends_at"),
        time(o, "expires_at"));
  }

  public Map<String, Object> processOffer(UUID id, ReplacementAuthority.Admission a) {
    var p = Objects.requireNonNull(a.verify());
    var c = new Command("DISPATCH_OFFER", id, id, null, null, null);
    current(a, p, c);
    boolean[] submit = {false}, confirmed = {false};
    var work =
        Objects.requireNonNull(
            tx.execute(
                status -> {
                  var o = offer(id);
                  var w = workflow((UUID) o.get("workflow_id"));
                  current(a, p, c);
                  policy(a, p, c, w);
                  o = offer(id);
                  if (!"OPEN".equals(w.get("state"))
                      || !Set.of("PREPARED", "DISPATCH_UNCERTAIN", "OFFERED")
                          .contains(o.get("state"))
                      || !time(o, "expires_at").isAfter(now())) throw new Conflict();
                  WorkerIntervals.lock(jdbc, (UUID) o.get("candidate_id"));
                  current(a, p, c);
                  policy(a, p, c, w);
                  a.requireCandidate(
                      (UUID) w.get("id"), (UUID) o.get("candidate_id"), time(o, "expires_at"));
                  current(a, p, c);
                  WorkerIntervals.requireAvailable(
                      jdbc,
                      (UUID) o.get("candidate_id"),
                      time(w, "starts_at"),
                      time(w, "ends_at"),
                      null);
                  confirmed[0] = "OFFERED".equals(o.get("state"));
                  submit[0] = "PREPARED".equals(o.get("state"));
                  if (submit[0])
                    jdbc.update(
                        "UPDATE replacement_offer SET state='DISPATCH_UNCERTAIN' WHERE id=?", id);
                  return offerWork(o, w);
                }));
    if (confirmed[0]) {
      current(a, p, c);
      a.requireDisclosure(c.action(), id);
      current(a, p, c);
      return Map.of("offerId", id.toString(), "state", "OFFERED");
    }
    // Persist possible submission BEFORE network I/O. Every retry performs lookup only.
    var receipt = submit[0] ? transport.submitOffer(work) : transport.lookupOffer(work);
    if (receipt == null || !work.equals(receipt.offer()) || receipt.applicationOfferId() == null)
      throw new Conflict();
    var result =
        Objects.requireNonNull(
            tx.execute(
                status -> {
                  var w = workflow(work.workflowId());
                  current(a, p, c);
                  policy(a, p, c, w);
                  var o = offer(id);
                  if (!"OPEN".equals(w.get("state")) || !time(o, "expires_at").isAfter(now()))
                    throw new Conflict();
                  WorkerIntervals.lock(jdbc, work.candidateId());
                  current(a, p, c);
                  policy(a, p, c, w);
                  a.requireCandidate(work.workflowId(), work.candidateId(), work.expiresAt());
                  current(a, p, c);
                  WorkerIntervals.requireAvailable(
                      jdbc, work.candidateId(), work.startsAt(), work.endsAt(), null);
                  if ("OFFERED".equals(o.get("state"))) {
                    if (!receipt.applicationOfferId().equals(o.get("application_offer_id")))
                      throw new Conflict();
                  } else if ("DISPATCH_UNCERTAIN".equals(o.get("state")))
                    jdbc.update(
                        "UPDATE replacement_offer SET state='OFFERED',application_offer_id=? WHERE"
                            + " id=?",
                        receipt.applicationOfferId(),
                        id);
                  else throw new Conflict();
                  return Map.<String, Object>of("offerId", id.toString(), "state", "OFFERED");
                }));
    current(a, p, c);
    a.requireDisclosure(c.action(), id);
    current(a, p, c);
    return result;
  }

  public Map<String, Object> processHandoff(
      UUID id, ReplacementAuthority.Admission a, boolean reconcileOnly) {
    var p = Objects.requireNonNull(a.verify());
    var c = new Command("HANDOFF", id, id, null, null, null);
    current(a, p, c);
    boolean[] submit = {false};
    java.util.concurrent.atomic.AtomicReference<Map<String, Object>> terminal =
        new java.util.concurrent.atomic.AtomicReference<>();
    var work =
        Objects.requireNonNull(
            tx.execute(
                status -> {
                  var w = workflow(id);
                  current(a, p, c);
                  policy(a, p, c, w);
                  if (Set.of("CONFIRMED", "REJECTED").contains(w.get("state")))
                    terminal.set(view(w));
                  else if (!Set.of("HANDOFF_PENDING", "HANDOFF_UNCERTAIN").contains(w.get("state")))
                    throw new Conflict();
                  var o = offer((UUID) w.get("selected_offer_id"));
                  submit[0] = !reconcileOnly && "HANDOFF_PENDING".equals(w.get("state"));
                  if ("HANDOFF_PENDING".equals(w.get("state")))
                    jdbc.update(
                        "UPDATE replacement_workflow SET state='HANDOFF_UNCERTAIN' WHERE id=?", id);
                  return new ReplacementTransport.Handoff(
                      (UUID) w.get("handoff_operation_id"),
                      id,
                      (UUID) w.get("original_assignment_id"),
                      (UUID) o.get("application_offer_id"),
                      (UUID) o.get("candidate_id"),
                      time(w, "starts_at"),
                      time(w, "ends_at"));
                }));
    if (terminal.get() != null) {
      current(a, p, c);
      a.requireDisclosure(c.action(), id);
      current(a, p, c);
      return terminal.get();
    }
    var receipt = submit[0] ? transport.submitHandoff(work) : transport.lookupHandoff(work);
    if (receipt == null
        || !work.equals(receipt.handoff())
        || !Set.of("PENDING", "CONFIRMED", "REJECTED").contains(receipt.outcome()))
      throw new Conflict();
    if ("CONFIRMED".equals(receipt.outcome())
        && (receipt.replacementAssignmentId() == null
            || receipt.replacementAssignmentId().equals(work.originalAssignmentId())
            || receipt.contractRevision() < 1
            || receipt.finalNoAssignment())) throw new Conflict();
    if ("REJECTED".equals(receipt.outcome())
        && (!receipt.finalNoAssignment()
            || receipt.replacementAssignmentId() != null
            || receipt.contractRevision() != 0)) throw new Conflict();
    if ("PENDING".equals(receipt.outcome())
        && (receipt.finalNoAssignment()
            || receipt.replacementAssignmentId() != null
            || receipt.contractRevision() != 0)) throw new Conflict();
    var result =
        Objects.requireNonNull(
            tx.execute(
                status -> {
                  var w = workflow(id);
                  current(a, p, c);
                  policy(a, p, c, w);
                  if ("CONFIRMED".equals(receipt.outcome())) {
                    WorkerIntervals.bindAssignment(
                        jdbc, receipt.replacementAssignmentId().toString(), work.candidateId());
                    current(a, p, c);
                    policy(a, p, c, w);
                  }
                  WorkerIntervals.lock(jdbc, work.candidateId());
                  current(a, p, c);
                  policy(a, p, c, w);
                  a.requireHandoff(
                      work, receipt, (ReplacementAuthority.Original) w.get("original_context"));
                  current(a, p, c);
                  if ("CONFIRMED".equals(w.get("state"))) {
                    if (!"CONFIRMED".equals(receipt.outcome())
                        || !receipt
                            .replacementAssignmentId()
                            .equals(w.get("replacement_assignment_id"))
                        || receipt.contractRevision()
                            != ((Number) w.get("contract_revision")).longValue())
                      throw new Conflict();
                    return view(w);
                  }
                  if (!Set.of("HANDOFF_PENDING", "HANDOFF_UNCERTAIN").contains(w.get("state")))
                    throw new Conflict();
                  if ("CONFIRMED".equals(receipt.outcome())) {
                    current(a, p, c);
                    jdbc.update(
                        "UPDATE worker_interval_claim SET active=false WHERE kind='REPLACEMENT' AND"
                            + " resource_id=?",
                        id);
                    jdbc.update(
                        """
                        INSERT INTO work_schedule(id,assignment_id,worker_id,starts_at,ends_at,time_zone,status,version,created_at,updated_at)
                        VALUES(?,?,?,?,?,'UTC','SCHEDULED',0,clock_timestamp(),clock_timestamp())
                        """,
                        UUID.randomUUID(),
                        receipt.replacementAssignmentId().toString(),
                        work.candidateId(),
                        Timestamp.from(work.startsAt()),
                        Timestamp.from(work.endsAt()));
                    jdbc.update(
                        "UPDATE replacement_workflow SET"
                            + " state='CONFIRMED',replacement_assignment_id=?,contract_revision=?"
                            + " WHERE id=?",
                        receipt.replacementAssignmentId(),
                        receipt.contractRevision(),
                        id);
                  } else if ("REJECTED".equals(receipt.outcome())) {
                    jdbc.update(
                        "UPDATE worker_interval_claim SET active=false WHERE kind='REPLACEMENT' AND"
                            + " resource_id=?",
                        id);
                    jdbc.update("UPDATE replacement_workflow SET state='REJECTED' WHERE id=?", id);
                  }
                  var r = view(workflow(id));
                  event(id, "replacement.handoff.observed", r);
                  return r;
                }));
    current(a, p, c);
    a.requireDisclosure(c.action(), id);
    current(a, p, c);
    return result;
  }

  public Map<String, Object> lookup(UUID id, ReplacementAuthority.Admission a) {
    var p = Objects.requireNonNull(a.verify());
    var c = new Command("LOOKUP", id, id, null, null, null);
    current(a, p, c);
    var result =
        Objects.requireNonNull(
            tx.execute(
                s -> {
                  var w = workflow(id);
                  current(a, p, c);
                  policy(a, p, c, w);
                  return view(w);
                }));
    current(a, p, c);
    a.requireDisclosure(c.action(), id);
    current(a, p, c);
    return result;
  }

  public static final class Conflict extends RuntimeException {}
}
