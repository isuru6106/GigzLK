package lk.gigzlk.operations.scheduling;

import java.util.List;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Component;

@Component
public final class UnavailableScheduleReadAuthorization
        implements ScheduleReadAuthorization {

    @Override
    public ScheduleVerifiedPrincipal requireAuthorizedQuery(
            ScheduleListQuery query
    ) {
        throw denied();
    }

    @Override
    public void requireAuthorizedDisclosure(
            ScheduleVerifiedPrincipal principal,
            ScheduleListQuery query,
            List<ScheduleSummary> results
    ) {
        throw denied();
    }

    private AccessDeniedException denied() {
        return new AccessDeniedException(
                "Schedule listing is unavailable"
        );
    }
}