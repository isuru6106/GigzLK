package lk.gigzlk.operations.authority;

/** Dependency failures are not HTTP decisions about the Operations caller. */
public final class AuthorityClientException extends RuntimeException {
    public enum Kind {
        SESSION_INVALID, SERVICE_AUTH_INVALID, SERVICE_ACCESS_DENIED,
        ASSIGNMENT_NOT_FOUND, AUTH_UNAVAILABLE, CONTRACT_UNAVAILABLE
    }

    private final Kind kind;

    public AuthorityClientException(Kind kind) {
        super(kind.name());
        this.kind = kind;
    }

    public Kind kind() { return kind; }
}
