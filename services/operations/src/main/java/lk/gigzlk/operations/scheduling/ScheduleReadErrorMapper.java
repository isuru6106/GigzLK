package lk.gigzlk.operations.scheduling;

import java.util.Optional;
import lk.gigzlk.operations.authority.AuthorityClientException;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;

/** Explicit mapping utility, not advice/controller/bean. No route is activated. */
public final class ScheduleReadErrorMapper {
    private ScheduleReadErrorMapper() {}

    public enum Stage { BEFORE_INBOUND, SERVICE_VERIFIED, SESSION_VERIFIED }
    public record Body(String code, String message) {}

    public static Optional<ResponseEntity<Body>> map(RuntimeException failure, Stage stage) {
        if (stage == null) return Optional.empty();
        if (failure instanceof ScheduleReadAdmissionException inbound) {
            return Optional.of(inbound.kind() == ScheduleReadAdmissionException.Kind.SERVICE_AUTH_INVALID
                    ? response(401, "SERVICE_AUTH_INVALID", "Service authentication failed.")
                    : response(403, "SERVICE_ACCESS_DENIED", "Service access denied."));
        }
        if (failure instanceof ScheduleReadDependencyException dependency) {
            return Optional.of(unavailable(dependency.dependency() == ScheduleReadDependencyException.Dependency.AUTH));
        }
        if (failure instanceof AuthorityClientException authority) {
            return switch (authority.kind()) {
                case SESSION_INVALID -> stage == Stage.BEFORE_INBOUND ? Optional.empty()
                        : Optional.of(response(401, "SESSION_INVALID", "Session is invalid."));
                case AUTH_UNAVAILABLE -> Optional.of(unavailable(true));
                case CONTRACT_UNAVAILABLE -> Optional.of(unavailable(false));
                // Without source/admission information these are not public responses.
                default -> Optional.empty();
            };
        }
        if (failure instanceof SchedulesNotFoundException && stage == Stage.SESSION_VERIFIED) {
            return Optional.of(response(404, SchedulesNotFoundException.CODE, "Schedules are unavailable."));
        }
        // No guessed mapping for generic denial, malformed context, storage failure or misuse.
        return Optional.empty();
    }

    private static ResponseEntity<Body> unavailable(boolean auth) {
        return response(503, auth ? "AUTH_UNAVAILABLE" : "CONTRACT_UNAVAILABLE",
                auth ? "Auth is unavailable." : "Contract is unavailable.");
    }

    private static ResponseEntity<Body> response(int status, String code, String message) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(new Body(code, message));
    }
}
