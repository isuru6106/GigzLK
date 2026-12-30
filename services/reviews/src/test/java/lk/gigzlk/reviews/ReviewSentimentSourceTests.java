package lk.gigzlk.reviews;

import static org.junit.jupiter.api.Assertions.*;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;

@SpringBootTest
class ReviewSentimentSourceTests {
  @Autowired ReviewSentimentSource source;
  @Autowired ReviewSubmissionService submissions;
  @Autowired PrivateReviewProjection moderation;
  @Autowired JdbcTemplate jdbc;
  @Autowired ReviewSentimentAuthority runtime;
  /** Synthetic approval/PII/current authority only, never a live consent assertion. */
  static class Fixture implements ReviewSentimentAuthority.Admission {
    final ReviewSubmissionAuthority.Principal p=new ReviewSubmissionAuthority.Principal("synthetic-sentiment",UUID.randomUUID());
    volatile boolean allowed=true;
    java.util.function.Consumer<String> hook=action -> {};
    public ReviewSubmissionAuthority.Principal verify(){if(!allowed)throw new AccessDeniedException("fixture denied");return p;}
    public void require(String action,UUID review,UUID owner,long revision,String policy,String fingerprint){hook.accept(action);verify();}
    public void requireApproval(UUID review,ReviewSentimentSource.Approval approval,String fingerprint){verify();}
  }
  UUID published() {
    var id=submissions.submit(new ReviewSubmissionTests.Synthetic(),new ReviewSubmissionService.Command(UUID.randomUUID(),UUID.randomUUID(),4,"Raw fixture text never exported automatically"));
    moderation.moderate(new PrivateReviewProjectionTests.Synthetic(),id,UUID.randomUUID(),0,PrivateReviewProjection.State.PUBLISHED);
    return id;
  }
  ReviewSentimentSource.Approval approval(UUID owner,long revision,String text,String policy) {
    return new ReviewSentimentSource.Approval(UUID.randomUUID(),owner,revision,policy,new ReviewSentimentSource.Projection(text,"en"),
      Instant.now().plusSeconds(300).truncatedTo(ChronoUnit.MICROS),"fixture-code-revision");
  }
  @Test void exactProjectionBindingAndPolicyAdvanceWithCurrentIdempotency() {
    var id=published();var f=new Fixture();var owner=UUID.randomUUID();var a=approval(owner,0,"Prompt fixture service","candidate-policy-v1");
    assertEquals(1,source.approve(f,id,a));assertEquals(1,source.approve(f,id,a));
    var snapshot=source.read(f,id,"sentiment");
    assertEquals("PRIVATE_ML_APPROVED",snapshot.visibility());
    assertEquals("{\"language\":\"en\",\"text\":\"Prompt fixture service\"}",snapshot.payload_json());
    assertEquals(owner,snapshot.source().owner());assertFalse(snapshot.toString().contains("Prompt fixture"));
    assertThrows(AccessDeniedException.class,()->source.read(f,id,"review_risk"));
    assertThrows(ReviewSubmissionService.Conflict.class,()->source.approve(f,id,new ReviewSentimentSource.Approval(a.id(),owner,0,"different-policy",a.projection(),a.expiresAt(),a.codeRevision())));
    assertEquals(2,source.approve(f,id,approval(owner,1,"New approved fixture projection","candidate-policy-v2")));
    assertEquals("candidate-policy-v2",source.read(f,id,"sentiment").policy_revision());
    f.allowed=false;assertThrows(AccessDeniedException.class,()->source.read(f,id,"sentiment"));
  }
  @Test void nativeHideCreatesAtomicPayloadFreeNoticeAndRepublishNeverRestoresApproval() {
    var id=published();var f=new Fixture();var a=approval(UUID.randomUUID(),0,"Synthetic approved","candidate-policy");source.approve(f,id,a);
    var moderator=new PrivateReviewProjectionTests.Synthetic();
    moderation.moderate(moderator,id,UUID.randomUUID(),1,PrivateReviewProjection.State.HIDDEN);
    var hidden=source.read(f,id,"sentiment");assertEquals("HIDDEN",hidden.visibility());assertEquals("{}",hidden.payload_json());assertEquals(2,hidden.revision());
    var notices=source.discover(f,100).stream().filter(c->c.reviewId().equals(id)).toList();
    assertEquals(2,notices.size());assertEquals(1,notices.stream().filter(c->c.kind().equals("PURGE")).count());
    assertEquals(notices,source.discover(f,100).stream().filter(c->c.reviewId().equals(id)).toList());
    for(var n:notices){source.acknowledge(f,n.eventId());source.acknowledge(f,n.eventId());}
    assertTrue(source.discover(f,100).stream().noneMatch(c->c.reviewId().equals(id)));
    moderation.moderate(moderator,id,UUID.randomUUID(),2,PrivateReviewProjection.State.PUBLISHED);
    assertEquals("HIDDEN",source.read(f,id,"sentiment").visibility());
    assertThrows(ReviewSubmissionService.Conflict.class,()->source.approve(f,id,a));
  }
  @Test void deletionIsStickyAndUnknownWithdrawalDoesNotInventPurgeSuccess() {
    var id=published();var f=new Fixture();var owner=UUID.randomUUID();source.approve(f,id,approval(owner,0,"Synthetic","candidate-policy"));
    assertEquals(2,source.withdraw(f,id,1,true));
    assertEquals("DELETED",source.read(f,id,"sentiment").visibility());assertEquals("{}",source.read(f,id,"sentiment").payload_json());
    assertThrows(AccessDeniedException.class,()->source.approve(f,id,approval(owner,2,"Synthetic new","candidate-policy")));
    assertThrows(AccessDeniedException.class,()->source.withdraw(f,UUID.randomUUID(),0,false));
    assertThrows(Exception.class,()->jdbc.update("UPDATE review_sentiment_source SET revision=1 WHERE review_id=?",id));
  }
  @Test void invalidOrUnsupportedProjectionNeverProducesPrivateSourceInput() {
    for(String text:List.of("", "   ","\u00a0","a\0b","x".repeat(10001),"\ud800"))assertThrows(IllegalArgumentException.class,()->new ReviewSentimentSource.Projection(text,"en"));
    for(String language:List.of("fr","eng","en_uk","en-","x".repeat(36)))assertThrows(IllegalArgumentException.class,()->new ReviewSentimentSource.Projection("fixture",language));
    assertThrows(IllegalArgumentException.class,()->new ReviewSentimentSource.Projection("fixture",null));
    assertDoesNotThrow(()->new ReviewSentimentSource.Projection("😀".repeat(10000),"en-GB"));
    assertThrows(AccessDeniedException.class,()->runtime.admit(null,UUID.randomUUID()));
  }
  @Test void authorityRevocationBeforeApprovalCommitRollsBackApprovalAndNotices() {
    var id=published();var f=new Fixture();var count=new java.util.concurrent.atomic.AtomicInteger();
    f.hook=action->{if(action.equals("APPROVE_PROJECTION") && count.incrementAndGet()==3)f.allowed=false;};
    assertThrows(AccessDeniedException.class,()->source.approve(f,id,approval(UUID.randomUUID(),0,"Synthetic","candidate-policy")));
    assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM review_sentiment_source WHERE review_id=?",Integer.class,id));
    assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM review_sentiment_approval WHERE review_id=?",Integer.class,id));
  }
  @Test void realLockWaitRechecksRevokedAuthorityBeforeAnyApprovalWrite() throws Exception {
    var id=published();var f=new Fixture();var command=approval(UUID.randomUUID(),0,"Synthetic","candidate-policy");
    try(var connection=Objects.requireNonNull(jdbc.getDataSource()).getConnection();var workers=Executors.newSingleThreadExecutor()) {
      connection.setAutoCommit(false);
      try(var lock=connection.prepareStatement("SELECT id FROM private_review_submission WHERE id=? FOR UPDATE")){lock.setObject(1,id);lock.executeQuery().close();}
      var admitted=new CountDownLatch(1);f.hook=action->admitted.countDown();
      var waiting=workers.submit(()->source.approve(f,id,command));assertTrue(admitted.await(5,TimeUnit.SECONDS));
      // Observe the real PostgreSQL lock wait, not a sleep-based scheduling assumption.
      boolean blocked=false;
      for(int i=0;i<200 && !blocked;i++){
        blocked=Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%private_review_submission%' AND pid<>pg_backend_pid())",Boolean.class));
        if(!blocked)Thread.sleep(10);
      }
      assertTrue(blocked);f.allowed=false;connection.commit();
      assertInstanceOf(AccessDeniedException.class,assertThrows(ExecutionException.class,()->waiting.get(10,TimeUnit.SECONDS)).getCause());
      assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM review_sentiment_approval WHERE review_id=?",Integer.class,id));
    }
  }
  @Test void expiredApprovalDeniesTextAndDiscoveryPersistsExpiryNotice() throws Exception {
    var id=published();var f=new Fixture();var a=approval(UUID.randomUUID(),0,"Synthetic","candidate-policy");
    a=new ReviewSentimentSource.Approval(a.id(),a.owner(),0,a.policy(),a.projection(),Instant.now().plusSeconds(2).truncatedTo(ChronoUnit.MICROS),a.codeRevision());source.approve(f,id,a);
    // Database clock determines expiry; poll authoritative time rather than Java comparisons.
    while(Boolean.TRUE.equals(jdbc.queryForObject("SELECT expires_at>clock_timestamp() FROM review_sentiment_approval WHERE id=?",Boolean.class,a.id())))Thread.sleep(20);
    assertEquals("HIDDEN",source.read(f,id,"sentiment").visibility());assertEquals("{}",source.read(f,id,"sentiment").payload_json());
    assertTrue(source.discover(f,100).stream().anyMatch(c->c.reviewId().equals(id)&&c.kind().equals("PURGE")));
    assertEquals(2,source.read(f,id,"sentiment").revision());
  }

  @Test void competingApprovalsSerializeOneRevisionAndCannotDoubleApprove() throws Exception {
    var id=published();var owner=UUID.randomUUID();var f=new Fixture();var start=new CountDownLatch(1);
    try(var workers=Executors.newFixedThreadPool(2)) {
      Callable<Boolean> write=()->{assertTrue(start.await(5,TimeUnit.SECONDS));try{source.approve(f,id,approval(owner,0,"Synthetic approved","candidate-policy"));return true;}catch(ReviewSubmissionService.Conflict expected){return false;}};
      var first=workers.submit(write);var second=workers.submit(write);start.countDown();
      assertNotEquals(first.get(10,TimeUnit.SECONDS),second.get(10,TimeUnit.SECONDS));
      assertEquals(1,jdbc.queryForObject("SELECT count(*) FROM review_sentiment_approval WHERE review_id=?",Integer.class,id));
      assertEquals(1,source.read(f,id,"sentiment").revision());
    }
  }
  @Test void failedNativeModerationRollsBackItsSourceInvalidationAndNotice() {
    var id=published();var f=new Fixture();source.approve(f,id,approval(UUID.randomUUID(),0,"Synthetic approved","candidate-policy"));
    class RevokedModerator extends PrivateReviewProjectionTests.Synthetic {
      int calls;
      @Override public PrivateReviewProjection.ModerationPolicy requireModeration(UUID review) {
        if(++calls==3)allowed=false;
        return super.requireModeration(review);
      }
    }
    assertThrows(AccessDeniedException.class,()->moderation.moderate(new RevokedModerator(),id,UUID.randomUUID(),1,PrivateReviewProjection.State.HIDDEN));
    assertEquals("PRIVATE_ML_APPROVED",source.read(f,id,"sentiment").visibility());
    assertEquals(1,jdbc.queryForObject("SELECT count(*) FROM review_sentiment_change WHERE review_id=?",Integer.class,id));
  }
  @Test void finalDisclosureCallbackRevocationReturnsNoSnapshot() {
    var id=published();var f=new Fixture();source.approve(f,id,approval(UUID.randomUUID(),0,"Synthetic approved","candidate-policy"));
    var checks=new java.util.concurrent.atomic.AtomicInteger();
    f.hook=action->{if(action.equals("DISCLOSE_APPROVED_PROJECTION")&&checks.incrementAndGet()==2)f.allowed=false;};
    assertThrows(AccessDeniedException.class,()->source.read(f,id,"sentiment"));
  }

  @Test void canonicalPayloadUsesPythonCompatibleLowercaseEscapesWithoutChangingLiteralText() {
    var input=new ReviewSentimentSource.Projection("Fixture \u000b \ud83d\ude00 literal \\uABCD","en");
    assertEquals("{\"language\":\"en\",\"text\":\"Fixture \\u000b \ud83d\ude00 literal \\\\uABCD\"}",input.canonical());
  }

  @Test void missingIndependentApprovalAttestationDeniesBeforePersistence() {
    var id=published();
    var a=new ReviewSentimentAuthority.Admission() {
      final ReviewSubmissionAuthority.Principal p=new ReviewSubmissionAuthority.Principal("fixture-no-approval",UUID.randomUUID());
      public ReviewSubmissionAuthority.Principal verify(){return p;}
      public void require(String action,UUID review,UUID owner,long revision,String policy,String hash){}
    };
    assertThrows(AccessDeniedException.class,()->source.approve(a,id,approval(UUID.randomUUID(),0,"Synthetic","candidate-policy")));
    assertEquals(0,jdbc.queryForObject("SELECT count(*) FROM review_sentiment_approval WHERE review_id=?",Integer.class,id));
  }
  @Test void nativeHideDuringCommitResponseWaitDeniesPreviouslyAssembledSnapshot() throws Exception {
    var id=published();var f=new Fixture();source.approve(f,id,approval(UUID.randomUUID(),0,"Synthetic approved","candidate-policy"));
    var committed=new CountDownLatch(1);var release=new CountDownLatch(1);
    var manager=new org.springframework.jdbc.datasource.DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource()));
    var first=new java.util.concurrent.atomic.AtomicBoolean(true);
    var heldManager=new org.springframework.transaction.PlatformTransactionManager() {
      public org.springframework.transaction.TransactionStatus getTransaction(org.springframework.transaction.TransactionDefinition definition){return manager.getTransaction(definition);}
      public void rollback(org.springframework.transaction.TransactionStatus status){manager.rollback(status);}
      public void commit(org.springframework.transaction.TransactionStatus status){
        manager.commit(status);
        if(first.getAndSet(false)) {committed.countDown();try{if(!release.await(10,TimeUnit.SECONDS))throw new IllegalStateException("fixture barrier");}catch(InterruptedException e){Thread.currentThread().interrupt();throw new IllegalStateException("fixture interrupted");}}
      }
    };
    var fixtureSource=new ReviewSentimentSource(jdbc,heldManager);
    try(var workers=Executors.newSingleThreadExecutor()) {
      var pending=workers.submit(()->fixtureSource.read(f,id,"sentiment"));
      try {
        assertTrue(committed.await(5,TimeUnit.SECONDS));
        moderation.moderate(new PrivateReviewProjectionTests.Synthetic(),id,UUID.randomUUID(),1,PrivateReviewProjection.State.HIDDEN);
      } finally {release.countDown();}
      assertInstanceOf(AccessDeniedException.class,assertThrows(ExecutionException.class,()->pending.get(10,TimeUnit.SECONDS)).getCause());
      assertEquals("{}",source.read(f,id,"sentiment").payload_json());
    }
  }
}
