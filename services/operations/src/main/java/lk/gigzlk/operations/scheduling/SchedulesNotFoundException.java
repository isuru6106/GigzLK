package lk.gigzlk.operations.scheduling;

import org.springframework.security.access.AccessDeniedException;

/** Concealed domain outcome. No HTTP route/exception mapper is enabled here. */
public final class SchedulesNotFoundException extends AccessDeniedException {
    public static final String CODE = "SCHEDULES_NOT_FOUND";

    public SchedulesNotFoundException() {
        super("Schedules are unavailable.");
    }

    public String code() { return CODE; }
}
