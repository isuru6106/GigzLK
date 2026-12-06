package lk.gigzlk.operations.scheduling;

import lk.gigzlk.operations.authority.AuthorityClientException;
import java.util.Objects;

/** Source and upstream code for internal diagnosis; no tokens or upstream body. */
public final class ScheduleReadDependencyException extends RuntimeException {
    public enum Dependency { AUTH, CONTRACT }
    private final Dependency dependency;
    private final AuthorityClientException.Kind upstreamKind;

    public ScheduleReadDependencyException(Dependency dependency, AuthorityClientException.Kind upstreamKind) {
        super(Objects.requireNonNull(dependency).name() + "_UNAVAILABLE");
        if (upstreamKind != AuthorityClientException.Kind.SERVICE_AUTH_INVALID
                && upstreamKind != AuthorityClientException.Kind.SERVICE_ACCESS_DENIED)
            throw new IllegalArgumentException("Expected outbound service proof/grant failure");
        this.dependency = dependency;
        this.upstreamKind = upstreamKind;
    }

    public Dependency dependency() { return dependency; }
    public AuthorityClientException.Kind upstreamKind() { return upstreamKind; }
}
