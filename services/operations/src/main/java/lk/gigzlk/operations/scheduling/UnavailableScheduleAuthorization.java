package lk.gigzlk.operations.scheduling;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

@Component
public final class UnavailableScheduleAuthorization
        implements ScheduleAuthorization {

    @Override
    public void requireAuthorizedAttempt(CreateScheduleCommand command) {
        throw new AccessDeniedException(
                "Schedule operation is unavailable"
        );
    }
}