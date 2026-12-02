package lk.gigzlk.operations.scheduling;

import java.util.Objects;
import java.util.UUID;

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

    public UUID create(CreateScheduleCommand command) {
        Objects.requireNonNull(command, "command is required");

        authorization.requireAuthorizedAttempt(command);

        return creation.create(
                command,
                () -> authorization.requireAuthorizedAttempt(command)
        );
    }
}