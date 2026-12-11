package lk.gigzlk.operations.scheduling;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Mounted read transport. Live admission and resource grants still default-deny. */
@RestController
public class ScheduleHttpController {
    public record Item(java.util.UUID id, String assignmentId, Instant startsAt, Instant endsAt,
            String timeZone, WorkSchedule.Status status, String version) {
        static Item from(ScheduleSummary row) {
            return new Item(row.id(), row.assignmentId(), row.startsAt(), row.endsAt(), row.timeZone(),
                    row.status(), Long.toString(row.version()));
        }
    }
    private final ScheduleHttpAuthority authority;
    private final ScheduleSummaryRepository repository;
    public ScheduleHttpController(ScheduleHttpAuthority authority, ScheduleSummaryRepository repository) {
        this.authority = authority;
        this.repository = repository;
    }

    @GetMapping("/internal/v1/operations/assignments/{assignmentId}/schedules")
    public ResponseEntity<?> list(HttpServletRequest request, @PathVariable String assignmentId,
            @RequestParam Map<String, String> params) {
        RequestBoundScheduleReadAuthorization admission = null;
        try {
            admission = authority.forRequest(request);
            if (admission == null) throw new ScheduleReadAdmissionException(
                    ScheduleReadAdmissionException.Kind.SERVICE_AUTH_INVALID);
            if (!params.keySet().equals(Set.of("from", "until"))
                    || request.getParameterMap().values().stream().anyMatch(values -> values.length != 1))
                throw new IllegalArgumentException("Invalid query");
            // UUID syntax is a transport constraint, never proof of assignment access.
            if (!assignmentId.matches("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"))
                throw new IllegalArgumentException("Invalid assignment");
            var query = new ScheduleListQuery(assignmentId.toLowerCase(java.util.Locale.ROOT),
                    Instant.parse(params.get("from")), Instant.parse(params.get("until")));
            var rows = new ScheduleReadService(admission, repository).list(query);
            return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                    .body(Map.of("schedules", rows.stream().map(Item::from).toList()));
        } catch (RuntimeException failure) {
            var stage = admission == null ? ScheduleReadErrorMapper.Stage.BEFORE_INBOUND : admission.failureStage();
            var mapped = ScheduleReadErrorMapper.map(failure, stage);
            if (mapped.isPresent()) return mapped.get();
            if (failure instanceof IllegalArgumentException || failure instanceof java.time.DateTimeException)
                return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
                        .body(new ScheduleReadErrorMapper.Body("INVALID_SCHEDULE_QUERY", "Invalid schedule query."));
            // No raw dependency exception, supplied credential or existence detail.
            return ResponseEntity.status(503).cacheControl(CacheControl.noStore())
                    .body(new ScheduleReadErrorMapper.Body("OPERATIONS_UNAVAILABLE", "Operations is unavailable."));
        }
    }
}
