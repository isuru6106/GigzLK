package lk.gigzlk.operations.scheduling;

public interface ScheduleAuthorization {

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