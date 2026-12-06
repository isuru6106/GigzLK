package lk.gigzlk.operations.scheduling;

import org.springframework.security.access.AccessDeniedException;
import java.util.Objects;

/** Only a future inbound verifier may establish these caller-facing failures. */
public final class ScheduleReadAdmissionException extends AccessDeniedException {
    public enum Kind { SERVICE_AUTH_INVALID, SERVICE_ACCESS_DENIED }
    private final Kind kind;

    public ScheduleReadAdmissionException(Kind kind) {
        super(Objects.requireNonNull(kind).name());
        this.kind = kind;
    }

    public Kind kind() { return kind; }
}
