package lk.gigzlk.operations.authority;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.Map;

/** Explicit construction only. Not a Spring bean and not an authorization adapter. */
public final class OperationsAuthorityClients implements AutoCloseable {
    private final AuthSessionClient auth;
    private final AssignmentContextClient assignments;

    private OperationsAuthorityClients(AuthSessionClient auth, AssignmentContextClient assignments) {
        this.auth = auth;
        this.assignments = assignments;
    }

    public AuthSessionClient auth() { return auth; }
    public AssignmentContextClient assignments() { return assignments; }

    public static OperationsAuthorityClients fromEnvironment(Map<String, String> env) {
        try {
            String issuer = required(env, "OPERATIONS_SERVICE_ASSERTION_ISSUER");
            String subject = required(env, "OPERATIONS_SERVICE_ASSERTION_SUBJECT");
            String authAudience = required(env, "OPERATIONS_SERVICE_ASSERTION_AUDIENCE");
            String contractAudience = required(env, "OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE");
            if (authAudience.equals(contractAudience) || authAudience.equals("marketplace") || contractAudience.equals("marketplace"))
                throw new IllegalArgumentException();
            String kid = required(env, "OPERATIONS_SERVICE_ASSERTION_KEY_ID");
            byte[] bytes;
            try (var stream = Files.newInputStream(Path.of(required(env, "OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE")))) {
                bytes = stream.readNBytes(16_385);
            }
            if (bytes.length > 16_384) throw new IllegalArgumentException();
            var key = ServiceAssertionSigner.readPkcs8Pem(new String(bytes, StandardCharsets.US_ASCII));
            var clock = Clock.systemUTC();
            var authEndpoint = URI.create(required(env, "OPERATIONS_AUTH_SESSION_CHECK_URL"));
            var contractEndpoint = URI.create(required(env, "OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL"));
            AuthorityHttp.endpoint(authEndpoint, "/internal/v1/auth/session/check");
            AuthorityHttp.endpoint(contractEndpoint, "/internal/v1/contracts/assignments/");
            var authSigner = new ServiceAssertionSigner(issuer, subject, authAudience, kid, key, clock);
            var contractSigner = new ServiceAssertionSigner(issuer, subject, contractAudience, kid, key, clock);
            var auth = new AuthSessionClient(authEndpoint, authSigner, clock, Duration.ofSeconds(3));
            try {
                return new OperationsAuthorityClients(auth, new AssignmentContextClient(contractEndpoint, contractSigner, clock, Duration.ofSeconds(3)));
            } catch (RuntimeException failure) { auth.close(); throw failure; }
        } catch (Exception ignored) {
            throw new IllegalArgumentException("Operations authority client configuration unavailable");
        }
    }

    private static String required(Map<String, String> env, String name) {
        String value = env.get(name);
        if (value == null || value.isBlank() || !value.equals(value.strip())) throw new IllegalArgumentException();
        return value;
    }

    @Override public void close() { try { auth.close(); } finally { assignments.close(); } }
}
