package lk.gigzlk.reviews;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Private audience-specific projection. No public/ML grant is inferred from a state label. */
@Service
public class PrivateReviewProjection {
  public enum State { PENDING, PUBLISHED, HIDDEN }
  public record Transition(State from, State to) {}
  public record ModerationPolicy(String revision, Set<Transition> transitions) {
    public ModerationPolicy {
      if(revision==null || !revision.matches("[\\x21-\\x7e]{1,100}") || transitions==null)
        throw new IllegalArgumentException();
      transitions=Set.copyOf(transitions);
    }
  }
  public interface Authority {
    ReviewSubmissionAuthority.Principal verify();
    ModerationPolicy requireModeration(UUID reviewId);
    /** Must authorize the exact reviewee, selected audience and all eligible projection rows. */
    SummaryPolicy requirePrivateSummary(UUID reviewee);
    default SummaryPolicy requirePrivateListing(UUID reviewee) {
      throw new AccessDeniedException("Private content disclosure unavailable");
    }
  }
  public record SummaryPolicy(Set<String> authoringRevisions, int minimumRating, int maximumRating, int roundingScale) {
    public SummaryPolicy {
      if(authoringRevisions==null || authoringRevisions.isEmpty() || authoringRevisions.size()>20
          || minimumRating>maximumRating || roundingScale<0 || roundingScale>4)
        throw new IllegalArgumentException();
      authoringRevisions=Set.copyOf(authoringRevisions);
      if(authoringRevisions.stream().anyMatch(r -> !r.matches("[\\x21-\\x7e]{1,100}")))
        throw new IllegalArgumentException();
    }
  }
  public record Summary(long count, BigDecimal average) {}
  public record VisibleReview(UUID reviewId, int rating, String text, java.time.Instant createdAt) {}
  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;
  public PrivateReviewProjection(JdbcTemplate jdbc, PlatformTransactionManager manager) {
    this.jdbc=jdbc;tx=new TransactionTemplate(manager);tx.setTimeout(15);
  }
  private void current(Authority authority, ReviewSubmissionAuthority.Principal p) {
    if(p==null || !p.equals(authority.verify())) throw new AccessDeniedException("Review authority changed");
  }
  public void moderate(Authority authority, UUID reviewId, UUID requestId, long expectedVersion, State target) {
    Objects.requireNonNull(reviewId);Objects.requireNonNull(requestId);Objects.requireNonNull(target);
    if(expectedVersion<0) throw new IllegalArgumentException();
    var p=authority.verify(); current(authority,p);
    var policy=authority.requireModeration(reviewId);
    if(policy==null) throw new AccessDeniedException("Moderation unavailable");
    tx.executeWithoutResult(status -> {
      jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", rows -> {}, "review-moderation:"+p.scope()+":"+requestId);
      var review=jdbc.queryForList("SELECT id FROM private_review_submission WHERE id=? FOR UPDATE",reviewId);
      if(review.isEmpty()) throw new AccessDeniedException("Review unavailable");
      current(authority,p);
      if(!policy.equals(authority.requireModeration(reviewId))) throw new AccessDeniedException("Policy changed");
      var previous=jdbc.queryForList("SELECT review_id,version,previous_state,state,policy_revision FROM private_review_moderation WHERE caller_scope=? AND request_id=?",p.scope(),requestId);
      if(!previous.isEmpty()) {
        var r=previous.getFirst();
        if(!reviewId.equals(r.get("review_id")) || ((Number)r.get("version")).longValue()!=expectedVersion+1
            || !target.name().equals(r.get("state")) || !policy.revision().equals(r.get("policy_revision")))
          throw new ReviewSubmissionService.Conflict();
        if(!policy.transitions().contains(new Transition(State.valueOf((String)r.get("previous_state")),target)))
          throw new AccessDeniedException("Original transition permission revoked");
      } else {
        var latest=jdbc.queryForList("SELECT version,state FROM private_review_moderation WHERE review_id=? ORDER BY version DESC LIMIT 1",reviewId);
        long version=latest.isEmpty()?0:((Number)latest.getFirst().get("version")).longValue();
        var from=latest.isEmpty()?State.PENDING:State.valueOf((String)latest.getFirst().get("state"));
        if(version!=expectedVersion || version==Long.MAX_VALUE) throw new ReviewSubmissionService.Conflict();
        if(!policy.transitions().contains(new Transition(from,target)) || from==target)
          throw new AccessDeniedException("Transition denied");
        jdbc.update("INSERT INTO private_review_moderation(review_id,version,caller_scope,request_id,actor_id,policy_revision,previous_state,state) VALUES(?,?,?,?,?,?,?,?)",
            reviewId,version+1,p.scope(),requestId,p.account(),policy.revision(),from.name(),target.name());
      }
      current(authority,p);
      if(!policy.equals(authority.requireModeration(reviewId))) throw new AccessDeniedException("Policy changed");
      current(authority,p);
    });
    current(authority,p);
    if(!policy.equals(authority.requireModeration(reviewId))) throw new AccessDeniedException("Policy changed");
    current(authority,p);
  }
  public Summary summary(Authority authority, UUID reviewee) {
    Objects.requireNonNull(reviewee);
    var p=authority.verify();current(authority,p);
    var policy=authority.requirePrivateSummary(reviewee);
    if(policy==null) throw new AccessDeniedException("Summary policy unavailable");
    current(authority,p);
    var parameters=new ArrayList<Object>();parameters.add(reviewee);
    parameters.add(policy.minimumRating());parameters.add(policy.maximumRating());
    var revisions=policy.authoringRevisions().stream().sorted().toList();
    parameters.addAll(revisions);
    var result=jdbc.queryForObject("""
        SELECT count(*) AS n,sum(r.rating) AS total FROM private_review_submission r
        JOIN LATERAL (SELECT state FROM private_review_moderation m WHERE m.review_id=r.id ORDER BY version DESC LIMIT 1) m ON true
        WHERE r.reviewee_id=? AND r.rating>=? AND r.rating<=? AND m.state='PUBLISHED' AND r.policy_revision IN (
        """+String.join(",",Collections.nCopies(revisions.size(),"?"))+")",(r,n) -> {
          long count=r.getLong("n");
          return new Summary(count,count==0?null:r.getBigDecimal("total").divide(BigDecimal.valueOf(count),policy.roundingScale(),RoundingMode.HALF_UP));
        },parameters.toArray());
    if(!policy.equals(authority.requirePrivateSummary(reviewee))) throw new AccessDeniedException("Summary policy changed");
    current(authority,p);
    return result;
  }
  public List<VisibleReview> list(Authority authority, UUID reviewee, int offset, int limit) {
    Objects.requireNonNull(reviewee);
    if(offset<0 || offset>10000 || limit<1 || limit>100) throw new IllegalArgumentException();
    var p=authority.verify();current(authority,p);
    var policy=authority.requirePrivateListing(reviewee);
    if(policy==null) throw new AccessDeniedException("Private disclosure policy unavailable");
    current(authority,p);
    var revisions=policy.authoringRevisions().stream().sorted().toList();
    var parameters=new ArrayList<Object>();parameters.add(reviewee);
    parameters.add(policy.minimumRating());parameters.add(policy.maximumRating());parameters.addAll(revisions);
    parameters.add(limit);parameters.add(offset);
    var result=jdbc.query("""
        SELECT r.id,r.rating,r.review_text,r.created_at FROM private_review_submission r
        JOIN LATERAL (SELECT state FROM private_review_moderation m WHERE m.review_id=r.id ORDER BY version DESC LIMIT 1) m ON true
        WHERE r.reviewee_id=? AND r.rating>=? AND r.rating<=? AND m.state='PUBLISHED' AND r.policy_revision IN (
        """+String.join(",",Collections.nCopies(revisions.size(),"?"))+") ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?",
        (r,n) -> new VisibleReview(r.getObject("id",UUID.class),r.getInt("rating"),r.getString("review_text"),
            r.getObject("created_at",java.time.OffsetDateTime.class).toInstant()),parameters.toArray());
    if(!policy.equals(authority.requirePrivateListing(reviewee))) throw new AccessDeniedException("Private disclosure policy changed");
    current(authority,p);
    return List.copyOf(result);
  }
}
