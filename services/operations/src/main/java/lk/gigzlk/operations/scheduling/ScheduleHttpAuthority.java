package lk.gigzlk.operations.scheduling;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Component;

/** Explicit request-local composition gate. No keys/grants are inferred from headers. */
@Component
public class ScheduleHttpAuthority {
    public RequestBoundScheduleReadAuthorization forRequest(HttpServletRequest request) {
        throw new ScheduleReadAdmissionException(ScheduleReadAdmissionException.Kind.SERVICE_AUTH_INVALID);
    }
}
