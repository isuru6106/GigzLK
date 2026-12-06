package lk.gigzlk.operations.authority;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static org.junit.jupiter.api.Assertions.*;

class AuthorityConfigurationTests {
    static KeyPair keys;
    @TempDir Path directory;

    @BeforeAll static void keys() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA"); generator.initialize(2048); keys = generator.generateKeyPair();
    }
    String pem() {
        return "-----BEGIN PRIVATE KEY-----\n" + Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(keys.getPrivate().getEncoded())
                + "\n-----END PRIVATE KEY-----\n";
    }
    Map<String, String> environment() throws Exception {
        Path file = directory.resolve("synthetic-test-key.pem"); Files.writeString(file, pem());
        return new HashMap<>(Map.of(
                "OPERATIONS_SERVICE_ASSERTION_ISSUER", "urn:gigzlk:local:service:operations",
                "OPERATIONS_SERVICE_ASSERTION_SUBJECT", "urn:gigzlk:local:service:operations",
                "OPERATIONS_SERVICE_ASSERTION_AUDIENCE", "urn:gigzlk:local:auth",
                "OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE", "urn:gigzlk:local:contract",
                "OPERATIONS_SERVICE_ASSERTION_KEY_ID", "test-key",
                "OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE", file.toString(),
                "OPERATIONS_AUTH_SESSION_CHECK_URL", "http://127.0.0.1:1/internal/v1/auth/session/check",
                "OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL", "http://127.0.0.1:1/internal/v1/contracts/assignments/"));
    }

    @Test void explicitConfigurationBuildsClientsWithoutNetworkOrChangingKey() throws Exception {
        var env = environment(); var path = Path.of(env.get("OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE"));
        var before = Files.readAllBytes(path);
        try (var clients = OperationsAuthorityClients.fromEnvironment(env)) {
            assertNotNull(clients.auth()); assertNotNull(clients.assignments());
        }
        assertArrayEquals(before, Files.readAllBytes(path));
    }
    @Test void pkcs8RoundTripPreservesKey() {
        assertArrayEquals(keys.getPrivate().getEncoded(), ServiceAssertionSigner.readPkcs8Pem(pem()).getEncoded());
    }
    @ParameterizedTest @ValueSource(strings = {"OPERATIONS_SERVICE_ASSERTION_ISSUER", "OPERATIONS_SERVICE_ASSERTION_SUBJECT",
            "OPERATIONS_SERVICE_ASSERTION_AUDIENCE", "OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE",
            "OPERATIONS_SERVICE_ASSERTION_KEY_ID", "OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE",
            "OPERATIONS_AUTH_SESSION_CHECK_URL", "OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL"})
    void incompleteConfigurationFailsClosed(String missing) throws Exception {
        var env = environment(); env.remove(missing);
        var error = assertThrows(IllegalArgumentException.class, () -> OperationsAuthorityClients.fromEnvironment(env));
        assertEquals("Operations authority client configuration unavailable", error.getMessage()); assertNull(error.getCause());
    }
    @ParameterizedTest @ValueSource(strings = {"urn:gigzlk:local:auth", "marketplace"})
    void serviceAudiencesCannotCollapseIntoEachOtherOrUserAudience(String audience) throws Exception {
        var env = environment(); env.put("OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE", audience);
        assertThrows(IllegalArgumentException.class, () -> OperationsAuthorityClients.fromEnvironment(env));
    }
    @Test void oversizedKeyFileFailsWithoutLeakingFileContentOrPath() throws Exception {
        var env = environment(); Path path = Path.of(env.get("OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE"));
        Files.writeString(path, "private-content-do-not-log".repeat(1000));
        var error = assertThrows(IllegalArgumentException.class, () -> OperationsAuthorityClients.fromEnvironment(env));
        assertFalse(error.toString().contains(path.toString())); assertFalse(error.toString().contains("private-content"));
    }
    @Test void weakKeysAreRejected() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA"); generator.initialize(1024);
        assertThrows(IllegalArgumentException.class, () -> new ServiceAssertionSigner("issuer", "subject", "audience", "kid", generator.generateKeyPair().getPrivate(), Clock.systemUTC()));
    }
    @ParameterizedTest @ValueSource(strings = {"", "private-key-material", "-----BEGIN PUBLIC KEY-----\nsecret\n-----END PUBLIC KEY-----"})
    void invalidPemIsRedacted(String pem) {
        var error = assertThrows(IllegalArgumentException.class, () -> ServiceAssertionSigner.readPkcs8Pem(pem));
        assertEquals("Invalid PKCS8 RSA private key", error.getMessage()); assertNull(error.getCause());
    }
    @Test void invalidUtf8AndNonObjectJsonAreRejected() {
        assertThrows(Exception.class, () -> AuthorityJson.object(new byte[]{'{', '"', (byte) 0x80, '"', ':', '1', '}'}));
        assertThrows(Exception.class, () -> AuthorityJson.object("[]".getBytes(StandardCharsets.UTF_8)));
        assertThrows(Exception.class, () -> AuthorityJson.object("null".getBytes(StandardCharsets.UTF_8)));
    }
    @Test void invalidDeadlinesAreRejected() {
        var signer = new ServiceAssertionSigner("issuer", "subject", "audience", "kid", keys.getPrivate(), Clock.systemUTC());
        var uri = URI.create("http://127.0.0.1:1/internal/v1/auth/session/check");
        assertThrows(IllegalArgumentException.class, () -> new AuthSessionClient(uri, signer, Clock.systemUTC(), Duration.ZERO));
        assertThrows(IllegalArgumentException.class, () -> new AuthSessionClient(uri, signer, Clock.systemUTC(), Duration.ofSeconds(4)));
    }
}
