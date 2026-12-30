package lk.gigzlk.reviews;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.sql.Timestamp;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.core.json.JsonWriteFeature;

/** Candidate source mechanics only. Runtime admission remains independently denied. */
@Service
public class ReviewSentimentSource {
  public record Projection(String text, String language) {
    public Projection {
      if (text==null || text.codePoints().allMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c)) || text.codePointCount(0,text.length())>10000 || text.indexOf(0)>=0
          || text.codePoints().anyMatch(c -> c>=0xd800 && c<=0xdfff)
          || language==null || language.length()>35
          || !language.matches("[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*")
          || !language.matches("(?i)en(-[A-Za-z0-9]{2,8})*")) throw new IllegalArgumentException("Invalid sentiment projection");
    }
    public String canonical() {
      var value=new TreeMap<String,String>();value.put("text",text);value.put("language",language);
      return JsonMapper.builder().disable(JsonWriteFeature.WRITE_HEX_UPPER_CASE).build().writeValueAsString(value);
    }
    @Override public String toString(){return "SentimentProjection[redacted]";}
  }
  public record Approval(UUID id, UUID owner, long expectedRevision, String policy, Projection projection,
                         Instant expiresAt, String codeRevision) {
    public Approval {
      if(id==null || owner==null || expectedRevision<0 || expectedRevision==Long.MAX_VALUE || policy==null || !policy.matches("[\\x21-\\x7e]{1,200}")
          || projection==null || expiresAt==null || expiresAt.getNano()%1000!=0 || codeRevision==null || !codeRevision.matches("[\\x21-\\x7e]{1,100}"))
        throw new IllegalArgumentException("Invalid approval binding");
    }
    @Override public String toString(){return "SentimentApproval[redacted]";}
  }
  public record SourceKey(String domain,String kind,UUID id,UUID owner) {}
  public record Snapshot(SourceKey source,long revision,String policy_revision,String visibility,String payload_json) {
    @Override public String toString(){return "SentimentSnapshot[redacted]";}
  }
  public record Change(UUID eventId,UUID reviewId,UUID owner,long revision,String policy,String kind) {}
  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;
  public ReviewSentimentSource(JdbcTemplate jdbc,PlatformTransactionManager manager) {
    this.jdbc=jdbc;tx=new TransactionTemplate(manager);tx.setTimeout(15);
  }
  private void current(ReviewSentimentAuthority.Admission a,ReviewSubmissionAuthority.Principal p) {
    if(p==null || !p.equals(a.verify())) throw ReviewSentimentAuthority.denied();
  }
  private void require(ReviewSentimentAuthority.Admission a,ReviewSubmissionAuthority.Principal p,
                       String action,UUID id,UUID owner,long revision,String policy,String fingerprint) {
    current(a,p);a.require(action,id,owner,revision,policy,fingerprint);current(a,p);
  }
  private void approveCurrent(ReviewSentimentAuthority.Admission a,ReviewSubmissionAuthority.Principal p,UUID id,Approval command,String hash) {
    require(a,p,"APPROVE_PROJECTION",id,command.owner(),command.expectedRevision(),command.policy(),hash);
    a.requireApproval(id,command,hash);current(a,p);
  }
  private void lockReview(UUID id) {
    if(jdbc.queryForList("SELECT id FROM private_review_submission WHERE id=? FOR UPDATE",id).isEmpty())
      throw ReviewSentimentAuthority.denied();
  }
  private Map<String,Object> row(UUID id) {
    var rows=jdbc.queryForList("SELECT s.*,a.payload_json,a.payload_fingerprint,a.expires_at,a.actor_scope,a.code_revision "
      +"FROM review_sentiment_source s LEFT JOIN review_sentiment_approval a ON a.id=s.approval_id WHERE s.review_id=? FOR UPDATE OF s",id);
    if(rows.isEmpty())throw ReviewSentimentAuthority.denied();return rows.getFirst();
  }
  private long revision(Map<String,Object> r){return ((Number)r.get("revision")).longValue();}
  private void notice(UUID id) {
    jdbc.update("INSERT INTO review_sentiment_change(review_id,owner_id,revision,policy_revision,kind) "
      +"SELECT review_id,owner_id,revision,policy_revision,CASE WHEN deleted THEN 'DELETED' WHEN approval_id IS NULL THEN 'PURGE' ELSE 'APPROVED' END "
      +"FROM review_sentiment_source WHERE review_id=?",id);
  }
  private boolean fresh(Map<String,Object> r) {
    return r.get("approval_id")!=null && Boolean.TRUE.equals(jdbc.queryForObject(
      "SELECT expires_at>clock_timestamp() FROM review_sentiment_approval WHERE id=?",Boolean.class,r.get("approval_id")));
  }
  private String moderation(UUID id) {
    var rows=jdbc.queryForList("SELECT state FROM private_review_moderation WHERE review_id=? ORDER BY version DESC LIMIT 1",id);
    return rows.isEmpty()?"PENDING":(String)rows.getFirst().get("state");
  }
  static String fingerprint(String value) {
    try {return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));}
    catch(java.security.NoSuchAlgorithmException e){throw new IllegalStateException("Digest unavailable");}
  }
  public long approve(ReviewSentimentAuthority.Admission a,UUID id,Approval command) {
    Objects.requireNonNull(id);Objects.requireNonNull(command);
    var p=a.verify();current(a,p);
    String payload=command.projection().canonical(), hash=fingerprint(payload);
    approveCurrent(a,p,id,command,hash);
    return Objects.requireNonNull(tx.execute(status -> {
      lockReview(id);
      approveCurrent(a,p,id,command,hash);
      if(!"PUBLISHED".equals(moderation(id)))throw ReviewSentimentAuthority.denied();
      jdbc.update("INSERT INTO review_sentiment_source(review_id,owner_id,revision,policy_revision) VALUES(?,?,0,?) ON CONFLICT DO NOTHING",id,command.owner(),command.policy());
      var r=row(id);
      if(!command.owner().equals(r.get("owner_id")) || Boolean.TRUE.equals(r.get("deleted")))throw ReviewSentimentAuthority.denied();
      var old=jdbc.queryForList("SELECT * FROM review_sentiment_approval WHERE id=?",command.id());
      if(!old.isEmpty()) {
        var saved=old.getFirst();
        if(!id.equals(saved.get("review_id")) || !command.id().equals(r.get("approval_id")) || !fresh(r)
            || !command.owner().equals(saved.get("owner_id")) || ((Number)saved.get("source_revision")).longValue()!=command.expectedRevision()+1
            || !hash.equals(saved.get("payload_fingerprint")) || !command.policy().equals(saved.get("policy_revision"))
            || !p.scope().equals(saved.get("actor_scope")) || !command.codeRevision().equals(saved.get("code_revision"))
            || !command.expiresAt().equals(((Timestamp)saved.get("expires_at")).toInstant()))throw new ReviewSubmissionService.Conflict();
      } else {
        if(revision(r)!=command.expectedRevision())throw new ReviewSubmissionService.Conflict();
        if(!Boolean.TRUE.equals(jdbc.queryForObject("SELECT ?::timestamptz>clock_timestamp()",Boolean.class,command.expiresAt().toString())))throw ReviewSentimentAuthority.denied();
        jdbc.update("INSERT INTO review_sentiment_approval(id,review_id,owner_id,policy_revision,payload_json,payload_fingerprint,actor_scope,expires_at,code_revision,source_revision) VALUES(?,?,?,?,?,?,?,?,?,?)",
          command.id(),id,command.owner(),command.policy(),payload,hash,p.scope(),command.expiresAt().atOffset(java.time.ZoneOffset.UTC),command.codeRevision(),command.expectedRevision()+1);
        jdbc.update("UPDATE review_sentiment_source SET revision=revision+1,policy_revision=?,approval_id=? WHERE review_id=?",command.policy(),command.id(),id);
        notice(id);
      }
      approveCurrent(a,p,id,command,hash);
      var finalRow=row(id);
      if(!fresh(finalRow))throw ReviewSentimentAuthority.denied();
      approveCurrent(a,p,id,command,hash);
      return revision(finalRow);
    }));
  }
  /** Internal candidate only; callers cannot choose an owner or substitute a purpose. */
  public Snapshot read(ReviewSentimentAuthority.Admission a,UUID id,String purpose) {
    if(!"sentiment".equals(purpose))throw ReviewSentimentAuthority.denied();
    var p=a.verify();current(a,p);
    var snapshot=tx.execute(status -> {
      lockReview(id);var r=row(id);
      var owner=(UUID)r.get("owner_id");long rev=revision(r);String policy=(String)r.get("policy_revision");
      boolean active=!Boolean.TRUE.equals(r.get("deleted")) && fresh(r) && "PUBLISHED".equals(moderation(id));
      require(a,p,active?"DISCLOSE_APPROVED_PROJECTION":"DISCLOSE_PURGE_REFERENCE",id,owner,rev,policy,active?(String)r.get("payload_fingerprint"):null);
      if(active && !fresh(row(id)))throw ReviewSentimentAuthority.denied();
      return new Snapshot(new SourceKey("reviews","review",id,owner),rev,policy,
        Boolean.TRUE.equals(r.get("deleted"))?"DELETED":active?"PRIVATE_ML_APPROVED":"HIDDEN",active?(String)r.get("payload_json"):"{}");
    });
    // A second locked current-state check prevents a mutation during the first
    // transaction's commit wait from disclosing the previously assembled payload.
    tx.executeWithoutResult(status -> {
      lockReview(id);var r=row(id);
      boolean active=!Boolean.TRUE.equals(r.get("deleted")) && fresh(r) && "PUBLISHED".equals(moderation(id));
      String visibility=Boolean.TRUE.equals(r.get("deleted"))?"DELETED":active?"PRIVATE_ML_APPROVED":"HIDDEN";
      if(revision(r)!=snapshot.revision() || !visibility.equals(snapshot.visibility()))throw ReviewSentimentAuthority.denied();
      require(a,p,active?"DISCLOSE_APPROVED_PROJECTION":"DISCLOSE_PURGE_REFERENCE",id,snapshot.source().owner(),
        snapshot.revision(),snapshot.policy_revision(),active?fingerprint(snapshot.payload_json()):null);
      if(active && !fresh(row(id)))throw ReviewSentimentAuthority.denied();
    });
    return snapshot;
  }
  public long withdraw(ReviewSentimentAuthority.Admission a,UUID id,long expected,boolean deleted) {
    var p=a.verify();current(a,p);
    return Objects.requireNonNull(tx.execute(status -> {
      lockReview(id);var r=row(id);
      require(a,p,"WITHDRAW_PROJECTION",id,(UUID)r.get("owner_id"),revision(r),(String)r.get("policy_revision"),null);
      if(revision(r)!=expected)throw new ReviewSubmissionService.Conflict();
      jdbc.update("UPDATE review_sentiment_source SET revision=revision+1,approval_id=NULL,deleted=deleted OR ? WHERE review_id=?",deleted,id);notice(id);
      require(a,p,"WITHDRAW_PROJECTION",id,(UUID)r.get("owner_id"),revision(r),(String)r.get("policy_revision"),null);
      return revision(row(id));
    }));
  }
  /** No timestamp/global sequence watermark: unacknowledged immutable notices repeat. */
  public List<Change> discover(ReviewSentimentAuthority.Admission a,int limit) {
    if(limit<1 || limit>100)throw new IllegalArgumentException();
    var p=a.verify();current(a,p);
    // Expiry becomes durable withdrawal; recheck DB time under the same review lock.
    var expired=jdbc.queryForList("SELECT s.review_id FROM review_sentiment_source s JOIN review_sentiment_approval a ON a.id=s.approval_id WHERE a.expires_at<=clock_timestamp() LIMIT ?",limit);
    for(var entry:expired)tx.executeWithoutResult(status -> {
      UUID id=(UUID)entry.get("review_id");lockReview(id);var r=row(id);
      require(a,p,"DISCOVER_WITHDRAWAL",id,(UUID)r.get("owner_id"),revision(r),(String)r.get("policy_revision"),null);
      if(r.get("approval_id")!=null && !fresh(r)) {jdbc.update("UPDATE review_sentiment_source SET revision=revision+1,approval_id=NULL WHERE review_id=?",id);notice(id);}
      require(a,p,"DISCOVER_WITHDRAWAL",id,(UUID)r.get("owner_id"),revision(r),(String)r.get("policy_revision"),null);
    });
    var result=jdbc.query("SELECT c.* FROM review_sentiment_change c WHERE NOT EXISTS(SELECT 1 FROM review_sentiment_ack a WHERE a.consumer_scope=? AND a.event_id=c.event_id) ORDER BY c.created_at,c.event_id LIMIT ?",
      (r,n)->new Change(r.getObject("event_id",UUID.class),r.getObject("review_id",UUID.class),r.getObject("owner_id",UUID.class),r.getLong("revision"),r.getString("policy_revision"),r.getString("kind")),p.scope(),limit);
    for(var c:result)require(a,p,"DISCOVER_WITHDRAWAL",c.reviewId(),c.owner(),c.revision(),c.policy(),null);
    current(a,p);return List.copyOf(result);
  }
  /** Receipt is consumer acceptance only; never a claim of completed downstream purge. */
  public void acknowledge(ReviewSentimentAuthority.Admission a,UUID eventId) {
    var p=a.verify();current(a,p);
    tx.executeWithoutResult(status -> {
      var rows=jdbc.queryForList("SELECT * FROM review_sentiment_change WHERE event_id=?",eventId);
      if(rows.isEmpty())throw ReviewSentimentAuthority.denied();var r=rows.getFirst();
      require(a,p,"ACK_CHANGE",(UUID)r.get("review_id"),(UUID)r.get("owner_id"),revision(r),(String)r.get("policy_revision"),null);
      jdbc.update("INSERT INTO review_sentiment_ack(consumer_scope,event_id) VALUES(?,?) ON CONFLICT DO NOTHING",p.scope(),eventId);
      require(a,p,"ACK_CHANGE",(UUID)r.get("review_id"),(UUID)r.get("owner_id"),revision(r),(String)r.get("policy_revision"),null);
    });
  }
}
