package lk.gigzlk.operations.scheduling;

import java.util.List;

public interface ScheduleReadAuthorization {

    ScheduleVerifiedPrincipal requireAuthorizedQuery(
            ScheduleListQuery query
    );

    void requireAuthorizedDisclosure(
            ScheduleVerifiedPrincipal principal,
            ScheduleListQuery query,
            List<ScheduleSummary> results
    );
}