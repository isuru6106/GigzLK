package lk.gigzlk.reviews;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.access.AccessDeniedException;

@SpringBootTest
class PrivateReviewProjectionTests {
  @Autowired PrivateReviewProjection projection;
  @Autowired ReviewSubmissionService submissions;
  static class Synthetic implements PrivateReviewProjection.Authority {
    final ReviewSubmissionAuthority.Principal principal=new ReviewSubmissionAuthority.Principal("synthetic-moderator",UUID.randomUUID());
    boolean allowed=true;
    boolean listing=false;
    public ReviewSubmissionAuthority.Principal verify(){return principal;}
    public PrivateReviewProjection.ModerationPolicy requireModeration(UUID id){
      if(!allowed) throw new AccessDeniedException("Fixture denial");
      return new PrivateReviewProjection.ModerationPolicy("synthetic-not-ratified",Set.of(
          new PrivateReviewProjection.Transition(PrivateReviewProjection.State.PENDING,PrivateReviewProjection.State.PUBLISHED),
          new PrivateReviewProjection.Transition(PrivateReviewProjection.State.PUBLISHED,PrivateReviewProjection.State.HIDDEN),
          new PrivateReviewProjection.Transition(PrivateReviewProjection.State.HIDDEN,PrivateReviewProjection.State.PUBLISHED)));
    }
    public PrivateReviewProjection.SummaryPolicy requirePrivateListing(UUID id){if(!listing)throw new AccessDeniedException("Fixture content denied");return requirePrivateSummary(id);}
    public PrivateReviewProjection.SummaryPolicy requirePrivateSummary(UUID id){if(!allowed)throw new AccessDeniedException("Fixture denial");return new PrivateReviewProjection.SummaryPolicy(Set.of("synthetic-v1"),2,7,2);}
  }
  @Test void privateProjectionChangesWithPublicationAndHidingWithoutGrantingPublicAccess(){
    var author=new ReviewSubmissionTests.Synthetic();var reader=new Synthetic();var assignment=UUID.randomUUID();
    var id=submissions.submit(author,new ReviewSubmissionService.Command(UUID.randomUUID(),assignment,4,"Synthetic"));
    var reviewee=author.policy.reviewee();
    assertEquals(new PrivateReviewProjection.Summary(0,null),projection.summary(reader,reviewee));
    var key=UUID.randomUUID();
    projection.moderate(reader,id,key,0,PrivateReviewProjection.State.PUBLISHED);
    projection.moderate(reader,id,key,0,PrivateReviewProjection.State.PUBLISHED);
    assertEquals(1,projection.summary(reader,reviewee).count());
    assertThrows(AccessDeniedException.class,()->projection.list(reader,reviewee,0,25));
    reader.listing=true;
    assertEquals(List.of(id),projection.list(reader,reviewee,0,25).stream().map(PrivateReviewProjection.VisibleReview::reviewId).toList());
    assertThrows(IllegalArgumentException.class,()->projection.list(reader,reviewee,0,101));
    assertEquals("4.00",projection.summary(reader,reviewee).average().toPlainString());
    assertThrows(ReviewSubmissionService.Conflict.class,()->projection.moderate(reader,id,UUID.randomUUID(),0,PrivateReviewProjection.State.HIDDEN));
    projection.moderate(reader,id,UUID.randomUUID(),1,PrivateReviewProjection.State.HIDDEN);
    assertNull(projection.summary(reader,reviewee).average());
    assertTrue(projection.list(reader,reviewee,0,25).isEmpty());
    reader.allowed=false;
    assertThrows(AccessDeniedException.class,()->projection.summary(reader,reviewee));
    assertThrows(AccessDeniedException.class,()->projection.moderate(reader,id,key,0,PrivateReviewProjection.State.PUBLISHED));
  }

  @Test void competingModeratorsCannotPublishTwoVersionsFromTheSameExpectedVersion() throws Exception {
    var author=new ReviewSubmissionTests.Synthetic();var moderator=new Synthetic();
    var id=submissions.submit(author,new ReviewSubmissionService.Command(UUID.randomUUID(),UUID.randomUUID(),4,"Synthetic"));
    var start=new java.util.concurrent.CountDownLatch(1);
    try(var workers=java.util.concurrent.Executors.newFixedThreadPool(2)){
      java.util.concurrent.Callable<Boolean> work=()->{
        assertTrue(start.await(5,java.util.concurrent.TimeUnit.SECONDS));
        try {projection.moderate(moderator,id,UUID.randomUUID(),0,PrivateReviewProjection.State.PUBLISHED);return true;}
        catch(ReviewSubmissionService.Conflict expected){return false;}
      };
      var a=workers.submit(work);var b=workers.submit(work);start.countDown();
      assertNotEquals(a.get(10,java.util.concurrent.TimeUnit.SECONDS),b.get(10,java.util.concurrent.TimeUnit.SECONDS));
      assertEquals(1,projection.summary(moderator,author.policy.reviewee()).count());
    }
  }
  @Test void savedRetryStillRequiresCurrentPermissionForItsExactOriginalTransition() {
    class CurrentPolicy extends Synthetic {
      boolean publication=true;
      @Override public PrivateReviewProjection.ModerationPolicy requireModeration(UUID id) {
        var policy=super.requireModeration(id);
        return publication?policy:new PrivateReviewProjection.ModerationPolicy(policy.revision(),Set.of(
            new PrivateReviewProjection.Transition(PrivateReviewProjection.State.PUBLISHED,PrivateReviewProjection.State.HIDDEN)));
      }
    }
    var author=new ReviewSubmissionTests.Synthetic();var moderator=new CurrentPolicy();
    var id=submissions.submit(author,new ReviewSubmissionService.Command(UUID.randomUUID(),UUID.randomUUID(),4,"Synthetic"));
    var key=UUID.randomUUID();
    projection.moderate(moderator,id,key,0,PrivateReviewProjection.State.PUBLISHED);
    moderator.publication=false;
    assertThrows(AccessDeniedException.class,()->projection.moderate(moderator,id,key,0,PrivateReviewProjection.State.PUBLISHED));
    assertEquals(1,projection.summary(moderator,author.policy.reviewee()).count());
  }
}
