package lk.gigzlk.dispute;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
@RestControllerAdvice(assignableTypes=DisputeHttpController.class)
public class DisputeHttpErrors {
 @ExceptionHandler(Exception.class)
 public ResponseEntity<?> error(Exception error){
  int status=error instanceof DisputeCaseRepository.CaseMutationConflictException || error instanceof DisputeIdempotentMutations.IdempotencyConflictException ?409:error instanceof IllegalArgumentException || error instanceof org.springframework.web.bind.ServletRequestBindingException || error instanceof org.springframework.http.converter.HttpMessageNotReadableException || error instanceof org.springframework.beans.TypeMismatchException ?400:error instanceof DisputeAuthorization.DeniedException?403:503;
  return ResponseEntity.status(status).header("Cache-Control","no-store").body(Map.of("code",status==400?"INVALID_REQUEST":status==403?"FORBIDDEN":status==409?"CONFLICT":"DISPUTE_UNAVAILABLE"));
 }
}
