package lk.gigzlk.operations.scheduling;

import java.util.Objects;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

@Service
public class ScheduleCancellationApplicationService {

    private final ScheduleCancellationAuthorization authorization;
    private final ScheduleCancellationService cancellation;

    public ScheduleCancellationApplicationService(
            ScheduleCancellationAuthorization authorization,
            ScheduleCancellationService cancellation
    ) {
        this.authorization = authorization;
        this.cancellation = cancellation;
    }

    public ScheduleCancellationResult cancel(CancelScheduleCommand suppliedCommand) {
        Objects.requireNonNull(suppliedCommand, "command is required");
        ScheduleVerifiedPrincipal principal = requirePrincipal(suppliedCommand);
        CancelScheduleCommand command = new CancelScheduleCommand(
                principal.callerScope(),
                suppliedCommand.requestId(),
                suppliedCommand.scheduleId(),
                suppliedCommand.expectedVersion()
        );

        authorization.requireAuthorizedAttempt(command);
        ScheduleCancellationResult result = cancellation.cancel(
                command,
                () -> {
                    requireSamePrincipal(command, principal);
                    authorization.requireAuthorizedAttempt(command);
                },
                assignmentId -> authorization.requireNewCancellation(command, assignmentId)
        );

        requireSamePrincipal(command, principal);
        authorization.requireResultDisclosure(command, result);
        return result;
    }

    private ScheduleVerifiedPrincipal requirePrincipal(CancelScheduleCommand command) {
        ScheduleVerifiedPrincipal principal = authorization.verifyPrincipal(command);
        if (principal == null) {
            throw new AccessDeniedException("Cancellation principal verification is unavailable");
        }
        return principal;
    }

    private void requireSamePrincipal(
            CancelScheduleCommand command, ScheduleVerifiedPrincipal original
    ) {
        if (!original.equals(requirePrincipal(command))) {
            throw new AccessDeniedException("Schedule principal changed during cancellation");
        }
    }
}