package lk.gigzlk.operations.scheduling;

import java.util.List;
import java.util.Objects;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

@Service
public class ScheduleReadService {

    private final ScheduleReadAuthorization authorization;
    private final ScheduleSummaryRepository repository;

    public ScheduleReadService(
            ScheduleReadAuthorization authorization,
            ScheduleSummaryRepository repository
    ) {
        this.authorization = authorization;
        this.repository = repository;
    }

    public List<ScheduleSummary> list(ScheduleListQuery query) {
        Objects.requireNonNull(query, "query is required");

        ScheduleVerifiedPrincipal principal =
                authorization.requireAuthorizedQuery(query);

        if (principal == null) {
            throw new AccessDeniedException(
                    "Schedule principal verification is unavailable"
            );
        }

        List<ScheduleSummary> results = List.copyOf(
                repository.findOverlapping(query)
        );

        authorization.requireAuthorizedDisclosure(
                principal,
                query,
                results
        );

        if (results.size() > 100) {
            throw new WindowTooLargeException();
        }

        return results;
    }

    public static final class WindowTooLargeException
            extends RuntimeException {

        public WindowTooLargeException() {
            super("Narrow the schedule query window");
        }
    }
}