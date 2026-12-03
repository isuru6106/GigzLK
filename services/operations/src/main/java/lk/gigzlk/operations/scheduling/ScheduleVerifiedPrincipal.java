package lk.gigzlk.operations.scheduling;

/**
 * Identity output from a trusted authorization adapter.
 *
 * Constructing this record does not authenticate anyone.
 * Production callers must obtain it through the reviewed verifier.
 */
public record ScheduleVerifiedPrincipal(
        String serviceIdentity,
        String accountIdentity
) {

    public ScheduleVerifiedPrincipal {
        // Apply the same strict validation used by scope encoding.
        SchedulePrincipalScope.encode(serviceIdentity, accountIdentity);
    }

    public String callerScope() {
        return SchedulePrincipalScope.encode(
                serviceIdentity,
                accountIdentity
        );
    }
}