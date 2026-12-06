package lk.gigzlk.operations.authority;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import static lk.gigzlk.operations.authority.AuthorityClientException.Kind.*;

/** An Auth result establishes session state at lookup time, not domain permission. */
public final class AuthSessionClient implements AutoCloseable {
    private final URI endpoint;
    private final ServiceAssertionSigner signer;
    private final Clock clock;
    private final AuthorityHttp http;

    public record Session(UUID accountId, UUID sessionId, Instant sessionExpiresAt, Instant checkedAt) {
        @Override public String toString() { return "AuthSession[redacted]"; }
    }

    public AuthSessionClient(URI endpoint, ServiceAssertionSigner signer, Clock clock, Duration timeout) {
        this.endpoint = AuthorityHttp.endpoint(endpoint, "/internal/v1/auth/session/check");
        this.signer = Objects.requireNonNull(signer);
        this.clock = Objects.requireNonNull(clock);
        this.http = new AuthorityHttp(timeout);
    }

    public Session check(String accessToken) {
        if (accessToken == null || accessToken.isBlank() || accessToken.length() > 16_384
                || accessToken.chars().anyMatch(c -> c <= 32 || c > 126))
            throw new AuthorityClientException(SESSION_INVALID);
        try {
            var response = http.send(endpoint, signer.issue(),
                    AuthorityJson.MAPPER.writeValueAsBytes(Map.of("accessToken", accessToken)));
            var body = AuthorityJson.object(response.body());
            if (response.statusCode() != 200) {
                var code = AuthorityJson.text(body, "code");
                if (response.statusCode() == 401 && code.equals("SESSION_INVALID")) throw new AuthorityClientException(SESSION_INVALID);
                if (response.statusCode() == 401 && code.equals("SERVICE_AUTH_INVALID")) throw new AuthorityClientException(SERVICE_AUTH_INVALID);
                if (response.statusCode() == 403 && code.equals("SERVICE_ACCESS_DENIED")) throw new AuthorityClientException(SERVICE_ACCESS_DENIED);
                throw new AuthorityClientException(AUTH_UNAVAILABLE);
            }
            AuthorityJson.fields(body, "status", "accountId", "sessionId", "sessionExpiresAt", "audience", "authenticationMethods");
            if (!AuthorityJson.text(body, "status").equals("ACTIVE")
                    || !AuthorityJson.text(body, "audience").equals("marketplace")
                    || !body.get("authenticationMethods").isArray()
                    || body.get("authenticationMethods").size() != 1
                    || !body.get("authenticationMethods").get(0).isString()
                    || !body.get("authenticationMethods").get(0).stringValue().equals("PASSWORD"))
                throw new AuthorityClientException(AUTH_UNAVAILABLE);
            var account = UUID.fromString(AuthorityJson.uuid(body, "accountId"));
            var session = UUID.fromString(AuthorityJson.uuid(body, "sessionId"));
            var expiry = Instant.parse(AuthorityJson.text(body, "sessionExpiresAt"));
            var checkedAt = clock.instant();
            if (!expiry.isAfter(checkedAt)) throw new AuthorityClientException(AUTH_UNAVAILABLE);
            return new Session(account, session, expiry, checkedAt);
        } catch (AuthorityClientException known) { throw known; }
        catch (Exception ignored) { throw new AuthorityClientException(AUTH_UNAVAILABLE); }
    }

    @Override public void close() { http.close(); }
}
