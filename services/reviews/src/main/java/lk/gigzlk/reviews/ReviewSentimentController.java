package lk.gigzlk.reviews;

import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

/** SecurityConfiguration still denies this route; no service registration is installed. */
@RestController
public class ReviewSentimentController {
  private final ReviewSentimentAuthority authority;
  private final ReviewSentimentSource source;
  public ReviewSentimentController(ReviewSentimentAuthority authority,ReviewSentimentSource source) {
    this.authority=authority;this.source=source;
  }
  @GetMapping("/internal/v1/reviews/{reviewId}/ml-source")
  public ResponseEntity<?> read(HttpServletRequest request,@PathVariable UUID reviewId,
                                 @RequestParam MultiValueMap<String,String> query) {
    var admission=authority.admit(request,reviewId);
    if(query.size()!=1 || !query.containsKey("purpose") || query.get("purpose").size()!=1
        || !"sentiment".equals(query.getFirst("purpose")))throw ReviewSentimentAuthority.denied();
    return ResponseEntity.ok().header("Cache-Control","no-store").body(source.read(admission,reviewId,"sentiment"));
  }
}
