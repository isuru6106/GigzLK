package lk.gigzlk.dispute;

import java.util.Map;
import java.util.Set;
import java.util.UUID;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Mounted persistence transport; security chain AND proof resolver still deny by default. */
@RestController
@Profile("persistence")
@RequestMapping("/api/v1/disputes")
public class DisputeHttpController {
    private final DisputeHttpAuthority authority;
    private final DisputeCaseApplicationService cases;
    private final DisputeCaseReadService reads;
    private final DisputeLifecycleReads pages;
    public DisputeHttpController(DisputeHttpAuthority authority, DisputeCaseApplicationService cases,
            DisputeCaseReadService reads, DisputeLifecycleReads pages) {
        this.authority=authority; this.cases=cases; this.reads=reads; this.pages=pages;
    }
    static UUID id(String value) {
        if(value==null || !value.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")) throw new IllegalArgumentException("Invalid identifier");
        return UUID.fromString(value);
    }
    static String text(Map<String,Object> body,String key,int maximum) {
        if(!(body.get(key) instanceof String value) || value.isBlank() || value.indexOf('\0')>=0 || value.codePointCount(0,value.length())>maximum) throw new IllegalArgumentException("Invalid text");
        return (String)body.get(key);
    }
    static long version(Map<String,Object> body) {
        String value=text(body,"expectedVersion",19);
        if(!value.matches("[1-9][0-9]*")) throw new IllegalArgumentException("Invalid version");
        long parsed=Long.parseLong(value);if(parsed==Long.MAX_VALUE)throw new IllegalArgumentException("Invalid version");return parsed;
    }
    static void fields(Map<String,Object> body,String...names) {
        if(body==null || !body.keySet().equals(Set.of(names)))throw new IllegalArgumentException("Invalid fields");
    }
    static Object wire(Object value) {
        if(value instanceof DisputeCaseRepository.MutationResult r) return Map.of("caseId",r.caseId(),"version",Long.toString(r.version()),"status",r.status(),"eventId",r.eventId());
        if(value instanceof DisputeCaseSummary r) return Map.of("caseId",r.caseId(),"assignmentId",r.assignmentId(),"version",Long.toString(r.version()),"status",r.status(),"createdAt",r.createdAt(),"updatedAt",r.updatedAt());
        if(value instanceof DisputeLifecycleReads.HistoryEntry r) return Map.of("version",Long.toString(r.version()),"action",r.action(),"createdAt",r.createdAt());
        if(value instanceof java.util.Optional<?> optional) return wire(optional.orElse(null));
        if(value instanceof java.util.List<?> list) return list.stream().map(DisputeHttpController::wire).toList();
        return value;
    }
    private static ResponseEntity<Object> response(Object value){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(wire(value));}
    @PostMapping
    public ResponseEntity<?> open(HttpServletRequest request,@RequestHeader("Idempotency-Key") String key,
            @RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body) {
        var proof=authority.resolve(request);fields(body,"assignmentId","reasonCode","description");
        return response(cases.openCase(proof,id(key),text(body,"assignmentId",200),text(body,"reasonCode",100),text(body,"description",4000),id(correlation)));
    }
    @GetMapping("/{caseId}")
    public ResponseEntity<?> read(HttpServletRequest request,@PathVariable String caseId){return response(reads.findSummary(authority.resolve(request),id(caseId)));}
    @GetMapping
    public ResponseEntity<?> list(HttpServletRequest request,@RequestParam String assignmentId,@RequestParam(defaultValue="25") int limit,@RequestParam(required=false) String afterCreatedAt,@RequestParam(required=false) String afterCaseId){var proof=authority.resolve(request);if((afterCreatedAt==null)!=(afterCaseId==null))throw new IllegalArgumentException("Cursor requires both fields");var cursor=afterCreatedAt==null?null:new DisputeLifecycleReads.CaseCursor(java.time.Instant.parse(afterCreatedAt),id(afterCaseId));return response(pages.list(proof,assignmentId,cursor,limit));}
    @GetMapping("/{caseId}/history")
    public ResponseEntity<?> history(HttpServletRequest request,@PathVariable String caseId,@RequestParam(defaultValue="0") long afterVersion,@RequestParam(defaultValue="25") int limit){return response(pages.history(authority.resolve(request),id(caseId),afterVersion,limit));}
    @PostMapping("/{caseId}/review")
    public ResponseEntity<?> review(HttpServletRequest request,@PathVariable String caseId,@RequestHeader("Idempotency-Key") String key,@RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body){var proof=authority.resolve(request);fields(body,"expectedVersion");return response(cases.startReview(proof,id(key),id(caseId),version(body),id(correlation)));}
    @PostMapping("/{caseId}/response-requests")
    public ResponseEntity<?> requestResponse(HttpServletRequest request,@PathVariable String caseId,@RequestHeader("Idempotency-Key") String key,@RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body){var proof=authority.resolve(request);fields(body,"expectedVersion","requestedAccountId");return response(cases.requestResponse(proof,id(key),id(caseId),version(body),text(body,"requestedAccountId",200),id(correlation)));}
    @PostMapping("/{caseId}/responses")
    public ResponseEntity<?> respond(HttpServletRequest request,@PathVariable String caseId,@RequestHeader("Idempotency-Key") String key,@RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body){var proof=authority.resolve(request);fields(body,"expectedVersion","responseRequestId","text");Object ref=body.get("responseRequestId");return response(cases.respond(proof,id(key),id(caseId),version(body),ref==null?null:id(text(body,"responseRequestId",36)),text(body,"text",4000),id(correlation)));}
    @PostMapping("/{caseId}/decisions")
    public ResponseEntity<?> resolve(HttpServletRequest request,@PathVariable String caseId,@RequestHeader("Idempotency-Key") String key,@RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body){var proof=authority.resolve(request);fields(body,"expectedVersion","outcomeCode","rationale");return response(cases.resolve(proof,id(key),id(caseId),version(body),text(body,"outcomeCode",100),text(body,"rationale",4000),id(correlation)));}
    @PostMapping("/{caseId}/withdrawal")
    public ResponseEntity<?> withdraw(HttpServletRequest request,@PathVariable String caseId,@RequestHeader("Idempotency-Key") String key,@RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body){var proof=authority.resolve(request);fields(body,"expectedVersion","rationale");return response(cases.withdraw(proof,id(key),id(caseId),version(body),text(body,"rationale",2000),id(correlation)));}
    @PostMapping("/{caseId}/closure")
    public ResponseEntity<?> close(HttpServletRequest request,@PathVariable String caseId,@RequestHeader("Idempotency-Key") String key,@RequestHeader("X-Correlation-ID") String correlation,@RequestBody Map<String,Object> body){var proof=authority.resolve(request);fields(body,"expectedVersion","rationale");return response(cases.close(proof,id(key),id(caseId),version(body),text(body,"rationale",2000),id(correlation)));}
}
