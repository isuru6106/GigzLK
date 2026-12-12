package lk.gigzlk.reviews;

import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ReviewSubmissionService {
  public record Command(UUID requestId, UUID assignmentId, int rating, String text) {
    public Command {
      if (requestId == null
          || assignmentId == null
          || text == null
          || text.codePointCount(0, text.length()) > 4000
          || text.codePoints().anyMatch(Character::isISOControl))
        throw new IllegalArgumentException();
    }
  }

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;

  public ReviewSubmissionService(JdbcTemplate jdbc, PlatformTransactionManager manager) {
    this.jdbc = jdbc;
    tx = new TransactionTemplate(manager);
    tx.setTimeout(15);
  }

  private void check(
      ReviewSubmissionAuthority.Admission admission,
      ReviewSubmissionAuthority.Principal principal,
      ReviewSubmissionAuthority.Policy policy,
      Command command) {
    if (!principal.equals(admission.verify())
        || !policy.equals(admission.requireEligible(command.assignmentId()))
        || !principal.equals(admission.verify()))
      throw new AccessDeniedException("Review authority changed");
  }

  public UUID submit(ReviewSubmissionAuthority.Admission admission, Command command) {
    var principal = admission.verify();
    if (principal == null) throw new AccessDeniedException("Review authority unavailable");
    var policy = admission.requireEligible(command.assignmentId());
    if (policy == null) throw new AccessDeniedException("Review policy unavailable");
    check(admission, principal, policy, command);
    if (command.rating() < policy.minimumRating()
        || command.rating() > policy.maximumRating()
        || command.text().codePointCount(0, command.text().length()) < policy.minimumText()
        || command.text().codePointCount(0, command.text().length()) > policy.maximumText())
      throw new IllegalArgumentException();
    var result =
        tx.execute(
            status -> {
              jdbc.query(
                  "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                  rows -> {},
                  "review:" + principal.scope() + ":" + command.requestId());
              check(admission, principal, policy, command);
              var previous =
                  jdbc.query(
                      "SELECT id,assignment_id,rating,review_text FROM private_review_submission"
                          + " WHERE caller_scope=? AND request_id=?",
                      (r, n) ->
                          new Object[] {
                            r.getObject(1, UUID.class),
                            r.getObject(2, UUID.class),
                            r.getInt(3),
                            r.getString(4)
                          },
                      principal.scope(),
                      command.requestId());
              if (!previous.isEmpty()) {
                var row = previous.getFirst();
                if (!command.assignmentId().equals(row[1])
                    || command.rating() != (Integer) row[2]
                    || !command.text().equals(row[3])) throw new Conflict();
                // Recovery is still bound to immutable accepted terms and current policy.
                var matches =
                    jdbc.queryForObject(
                        "SELECT count(*) FROM private_review_submission WHERE id=? AND"
                            + " contract_id=? AND accepted_contract_revision=? AND completion_id=?"
                            + " AND reviewee_id=? AND policy_revision=? AND duplicate_scope=?",
                        Long.class,
                        row[0],
                        policy.contractId(),
                        policy.acceptedContractRevision(),
                        policy.completionId(),
                        policy.reviewee(),
                        policy.revision(),
                        policy.duplicateScope());
                if (matches == null || matches != 1) throw new Conflict();
                return (UUID) row[0];
              }
              jdbc.query(
                  "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                  rows -> {},
                  "review-duplicate:" + policy.duplicateScope());
              check(admission, principal, policy, command);
              if (jdbc.queryForObject(
                      "SELECT count(*) FROM private_review_submission WHERE duplicate_scope=?",
                      Long.class,
                      policy.duplicateScope())
                  != 0) throw new Conflict();
              var id = UUID.randomUUID();
              jdbc.update(
                  "INSERT INTO"
                      + " private_review_submission(id,caller_scope,request_id,assignment_id,reviewer_id,reviewee_id,contract_id,accepted_contract_revision,completion_id,policy_revision,duplicate_scope,rating,review_text)"
                      + " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                  id,
                  principal.scope(),
                  command.requestId(),
                  command.assignmentId(),
                  principal.account(),
                  policy.reviewee(),
                  policy.contractId(),
                  policy.acceptedContractRevision(),
                  policy.completionId(),
                  policy.revision(),
                  policy.duplicateScope(),
                  command.rating(),
                  command.text());
              jdbc.update(
                  "INSERT INTO private_review_outbox(event_id,review_id,event_type) VALUES"
                      + " (?,?,'review.private.recorded')",
                  UUID.randomUUID(),
                  id);
              check(admission, principal, policy, command);
              return id;
            });
    check(admission, principal, policy, command);
    admission.requireDisclosure(command.assignmentId());
    check(admission, principal, policy, command);
    return result;
  }

  public static final class Conflict extends RuntimeException {}
}
