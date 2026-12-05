package lk.gigzlk.operations.scheduling;

import java.util.Objects;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

@Service
public class ScheduleReschedulingApplicationService {

    private final ScheduleReschedulingAuthorization authorization;
    private final ScheduleReschedulingService rescheduling;

    public ScheduleReschedulingApplicationService(
            ScheduleReschedulingAuthorization authorization,
            ScheduleReschedulingService rescheduling
    ) {
        this.authorization = authorization;
        this.rescheduling = rescheduling;
    }

    public ScheduleReschedulingResult reschedule(RescheduleScheduleCommand suppliedCommand) {
        Objects.requireNonNull(suppliedCommand, "command is required");
        ScheduleVerifiedPrincipal principal = requirePrincipal(suppliedCommand);
        RescheduleScheduleCommand command = new RescheduleScheduleCommand(
                principal.callerScope(),
                suppliedCommand.requestId(),
                suppliedCommand.scheduleId(),
                suppliedCommand.expectedVersion(),
                suppliedCommand.startsAt(),
                suppliedCommand.endsAt(),
                suppliedCommand.timeZone()
        );

        authorization.requireAuthorizedAttempt(command);
        ScheduleReschedulingResult result = rescheduling.reschedule(
                command,
                () -> {
                    requireSamePrincipal(command, principal);
                    authorization.requireAuthorizedAttempt(command);
                },
                assignmentId -> authorization.requireNewRescheduling(command, assignmentId)
        );

        requireSamePrincipal(command, principal);
        authorization.requireResultDisclosure(command, result);
        return result;
    }

    private ScheduleVerifiedPrincipal requirePrincipal(RescheduleScheduleCommand command) {
        ScheduleVerifiedPrincipal principal = authorization.verifyPrincipal(command);
        if (principal == null) {
            throw new AccessDeniedException("Rescheduling principal verification is unavailable");
        }
        return principal;
    }

    private void requireSamePrincipal(
            RescheduleScheduleCommand command, ScheduleVerifiedPrincipal original
    ) {
        if (!original.equals(requirePrincipal(command))) {
            throw new AccessDeniedException("Schedule principal changed during rescheduling");
        }
    }
}