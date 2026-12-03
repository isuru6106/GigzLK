package lk.gigzlk.operations.scheduling;

import java.util.Objects;
import java.util.UUID;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

@Service
public class ScheduleApplicationService {

    private final ScheduleAuthorization authorization;
    private final ScheduleCreationService creation;

    public ScheduleApplicationService(
            ScheduleAuthorization authorization,
            ScheduleCreationService creation
    ) {
        this.authorization = authorization;
        this.creation = creation;
    }

    public UUID create(CreateScheduleCommand suppliedCommand) {
        Objects.requireNonNull(suppliedCommand, "command is required");

        ScheduleVerifiedPrincipal principal =
                requirePrincipal(suppliedCommand);

        // The supplied callerId is not used as the persistence identity.
        CreateScheduleCommand command = new CreateScheduleCommand(
                principal.callerScope(),
                suppliedCommand.requestId(),
                suppliedCommand.assignmentId(),
                suppliedCommand.startsAt(),
                suppliedCommand.endsAt(),
                suppliedCommand.timeZone()
        );

        authorization.requireAuthorizedAttempt(command);

        UUID scheduleId = Objects.requireNonNull(
                creation.create(
                        command,
                        () -> {
                            requireSamePrincipal(command, principal);
                            authorization.requireAuthorizedAttempt(command);
                        },
                        () -> authorization.requireNewCreation(command)
                ),
                "Schedule creation returned no result"
        );

        // Identity must remain the same before result disclosure.
        requireSamePrincipal(command, principal);
        authorization.requireResultDisclosure(command, scheduleId);

        return scheduleId;
    }

    private ScheduleVerifiedPrincipal requirePrincipal(
            CreateScheduleCommand command
    ) {
        ScheduleVerifiedPrincipal principal =
                authorization.verifyPrincipal(command);

        if (principal == null) {
            throw new AccessDeniedException(
                    "Schedule principal verification is unavailable"
            );
        }

        return principal;
    }

    private void requireSamePrincipal(
            CreateScheduleCommand command,
            ScheduleVerifiedPrincipal original
    ) {
        ScheduleVerifiedPrincipal current = requirePrincipal(command);

        if (!original.equals(current)) {
            throw new AccessDeniedException(
                    "Schedule principal changed during the operation"
            );
        }
    }
}