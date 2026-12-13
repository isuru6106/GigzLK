package lk.gigzlk.reviews;

import jakarta.servlet.http.HttpServletRequest;
import java.util.*;
import org.springframework.http.*;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

/** Proposed internal transport. Existing security denies these routes; no public feed is installed. */
@RestController
public class ReviewProjectionController {
  private final ReviewProjectionAuthority authority;
  private final PrivateReviewProjection service;
  public ReviewProjectionController(ReviewProjectionAuthority authority, PrivateReviewProjection service) {
    this.authority=authority;this.service=service;
  }
  private PrivateReviewProjection.Authority admission(HttpServletRequest request, UUID reviewee) {
    var source=authority.admit(request,reviewee);
    var principal=source.verify();
    if(principal==null) throw new org.springframework.security.access.AccessDeniedException("Unavailable");
    return new PrivateReviewProjection.Authority(){
      public ReviewSubmissionAuthority.Principal verify(){
        if(!principal.equals(source.verify())) throw new org.springframework.security.access.AccessDeniedException("Principal changed");
        return principal;
      }
      public PrivateReviewProjection.ModerationPolicy requireModeration(UUID id){
        verify();var policy=source.requireModeration(id);verify();return policy;
      }
      public PrivateReviewProjection.SummaryPolicy requirePrivateSummary(UUID id){
        verify();var policy=source.requirePrivateSummary(id);verify();return policy;
      }
      public PrivateReviewProjection.SummaryPolicy requirePrivateListing(UUID id){
        verify();var policy=source.requirePrivateListing(id);verify();return policy;
      }
    };
  }
  private UUID uuid(String value){
    if(value==null || !value.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))throw new IllegalArgumentException();
    return UUID.fromString(value);
  }
  private ResponseEntity<?> response(Object value){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);}
  @GetMapping("/internal/v1/reviews/reviewees/{reviewee}/private-summary")
  public ResponseEntity<?> summary(HttpServletRequest request,@PathVariable String reviewee,@RequestParam MultiValueMap<String,String> query){
    var id=uuid(reviewee);var admission=admission(request,id);
    if(!query.isEmpty())throw new IllegalArgumentException();
    return response(service.summary(admission,id));
  }
  @GetMapping("/internal/v1/reviews/reviewees/{reviewee}/private-reviews")
  public ResponseEntity<?> list(HttpServletRequest request,@PathVariable String reviewee,@RequestParam MultiValueMap<String,String> query){
    var id=uuid(reviewee);var admission=admission(request,id);
    if(query.keySet().stream().anyMatch(k -> !Set.of("offset","limit").contains(k))
        || query.values().stream().anyMatch(v -> v.size()!=1 || !v.getFirst().matches("[0-9]{1,5}")))throw new IllegalArgumentException();
    int offset=Integer.parseInt(query.getFirst("offset")==null?"0":query.getFirst("offset"));
    int limit=Integer.parseInt(query.getFirst("limit")==null?"25":query.getFirst("limit"));
    return response(service.list(admission,id,offset,limit));
  }
}
