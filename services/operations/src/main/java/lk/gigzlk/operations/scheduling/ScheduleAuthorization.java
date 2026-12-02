package lk.gigzlk.operations.scheduling;
import java.util.UUID;
public interface ScheduleAuthorization {
    default void requireNewCreation(CreateScheduleCommand command) {
    throw new org.springframework.security.access.AccessDeniedException(
            "Schedule creation authorization is unavailable"
    );
    }

    /**
     * Authorize disclosure of this actual schedule ID.
     * A live adapter must resolve and validate its resource binding;
     * the assignment supplied in the command alone is insufficient.
     */
    default void requireResultDisclosure(
            CreateScheduleCommand command,
            UUID scheduleId
    ) {
        throw new org.springframework.security.access.AccessDeniedException(
                "Schedule result authorization is unavailable"
        );
    }
    /**
     * Must verify service identity, delegated user/session context,
     * assignment binding and current permission for this exact attempt.
     *
     * The verified stable principal must match command.callerId().
     * A callerId supplied by a caller does not establish identity.
     *
     * Applies before both new creation and saved-result replay.
     * Missing or unavailable required context must deny access.
     *
     * This is an isolated application port, not a live wire contract.
     * Creation/replay policy and commit-time freshness remain unresolved.
     */
    void requireAuthorizedAttempt(CreateScheduleCommand command);
}