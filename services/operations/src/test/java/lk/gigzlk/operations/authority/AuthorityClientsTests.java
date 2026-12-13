package lk.gigzlk.operations.authority;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpHeaders;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import static org.junit.jupiter.api.Assertions.*;
import static lk.gigzlk.operations.authority.AuthorityClientException.Kind.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AuthorityClientsTests {
    static KeyPair keys;
    static final Clock CLOCK = Clock.systemUTC();
    static final UUID ASSIGNMENT = UUID.fromString("11111111-1111-4111-8111-111111111111");
    static final String WORKER = "22222222-2222-4222-8222-222222222222";
    static final String PUBLISHER = "33333333-3333-4333-8333-333333333333";
    static final String CONTRACT = "44444444-4444-4444-8444-444444444444";
    static final String SESSION = "55555555-5555-4555-8555-555555555555";
    static final String USER_TOKEN = "synthetic-user-token-do-not-log";
    HttpServer server;
    java.util.concurrent.ExecutorService executor;
    AtomicInteger requests = new AtomicInteger();
    AtomicReference<String> responseBody = new AtomicReference<>();
    AtomicReference<String> receivedBody = new AtomicReference<>();
    AtomicReference<String> receivedPath = new AtomicReference<>();
    List<String> assertions = java.util.Collections.synchronizedList(new ArrayList<>());
    int status = 200;
    String contentType = "application/json", cacheControl = "no-store", encoding;
    int delayHeaders, delayBody;
    boolean chunked;

    @BeforeAll static void keys() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA"); generator.initialize(2048); keys = generator.generateKeyPair();
    }
    @BeforeEach void start() throws Exception {
        responseBody.set(session());
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        executor = Executors.newVirtualThreadPerTaskExecutor(); server.setExecutor(executor);
        server.createContext("/", this::respond); server.start();
    }
    @AfterEach void stop() { server.stop(0); executor.shutdownNow(); }

    void respond(HttpExchange exchange) {
        try (exchange) {
            requests.incrementAndGet();
            assertions.add(exchange.getRequestHeaders().getFirst("Authorization").substring(7));
            receivedBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            receivedPath.set(exchange.getRequestMethod() + " " + exchange.getRequestURI());
            if (delayHeaders > 0) Thread.sleep(delayHeaders);
            exchange.getResponseHeaders().set("Content-Type", contentType);
            if (cacheControl != null) exchange.getResponseHeaders().set("Cache-Control", cacheControl);
            if (encoding != null) exchange.getResponseHeaders().set("Content-Encoding", encoding);
            if (status == 302) exchange.getResponseHeaders().set("Location", endpoint("/redirect-target").toString());
            byte[] bytes = responseBody.get().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, chunked ? 0 : bytes.length);
            if (delayBody > 0) { exchange.getResponseBody().write(' '); exchange.getResponseBody().flush(); Thread.sleep(delayBody); }
            exchange.getResponseBody().write(bytes);
        } catch (Exception ignored) { /* A deadline or oversized-body test cancels the connection. */ }
    }
    URI endpoint(String path) { return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path); }
    ServiceAssertionSigner signer(String audience) {
        return new ServiceAssertionSigner("urn:gigzlk:local:service:operations", "urn:gigzlk:local:service:operations",
                audience, "operations-test", keys.getPrivate(), CLOCK);
    }
    AuthSessionClient auth() { return auth(Duration.ofSeconds(2)); }
    AuthSessionClient auth(Duration timeout) {
        return new AuthSessionClient(endpoint("/internal/v1/auth/session/check"), signer("urn:gigzlk:local:auth"), CLOCK, timeout);
    }
    AssignmentContextClient assignments() {
        return new AssignmentContextClient(endpoint("/internal/v1/contracts/assignments/"), signer("urn:gigzlk:local:contract"), CLOCK, Duration.ofSeconds(2));
    }
    static String session() {
        return "{\"status\":\"ACTIVE\",\"accountId\":\"" + WORKER + "\",\"sessionId\":\"" + SESSION
                + "\",\"audience\":\"marketplace\",\"sessionExpiresAt\":\"" + Instant.now().plusSeconds(600)
                + "\",\"authenticationMethods\":[\"PASSWORD\"]}";
    }
    static String assignment() {
        return "{\"assignmentId\":\"" + ASSIGNMENT + "\",\"contractId\":\"" + CONTRACT
                + "\",\"workerAccountId\":\"" + WORKER + "\",\"publisherAccountId\":\"" + PUBLISHER
                + "\",\"state\":\"CONTRACT_ACCEPTED\",\"revision\":7,\"acceptedContractRevision\":2}";
    }
    void failure(AuthorityClientException.Kind kind, org.junit.jupiter.api.function.Executable action) {
        var error = assertThrows(AuthorityClientException.class, action);
        assertEquals(kind, error.kind());
        assertFalse(error.toString().contains(USER_TOKEN)); assertNull(error.getCause());
    }

    @Test void authDerivesIdentityFromAuthoritativeResponseAndUsesPostBody() throws Exception {
        try (var client = auth()) {
            var result = client.check(USER_TOKEN);
            assertEquals(UUID.fromString(WORKER), result.accountId());
            assertEquals(UUID.fromString(SESSION), result.sessionId());
            assertTrue(result.sessionExpiresAt().isAfter(result.checkedAt()));
            assertEquals("POST /internal/v1/auth/session/check", receivedPath.get());
            assertEquals(USER_TOKEN, AuthorityJson.text(AuthorityJson.object(receivedBody.get().getBytes(StandardCharsets.UTF_8)), "accessToken"));
            assertFalse(result.toString().contains(SESSION));
        }
    }

    @Test void assignmentChecksExactBindingAndKeepsRevisionsDistinct() {
        responseBody.set(assignment());
        try (var client = assignments()) {
            var result = client.lookup(ASSIGNMENT);
            assertEquals(ASSIGNMENT, result.assignmentId()); assertEquals(UUID.fromString(CONTRACT), result.contractId());
            assertEquals(7, result.revision()); assertEquals(2, result.acceptedContractRevision());
            assertEquals("GET /internal/v1/contracts/assignments/" + ASSIGNMENT, receivedPath.get());
            assertEquals("", receivedBody.get());
        }
    }

    @Test void repeatedAttemptsHaveFreshSignedProofAndSeparateReceiverAudiences() throws Exception {
        try (var auth = auth(); var contracts = assignments()) {
            auth.check(USER_TOKEN); auth.check(USER_TOKEN);
            responseBody.set(assignment()); contracts.lookup(ASSIGNMENT); contracts.lookup(ASSIGNMENT);
        }
        var ids = new java.util.HashSet<String>();
        for (int i = 0; i < assertions.size(); i++) {
            var parts = assertions.get(i).split("\\.");
            var decoder = Base64.getUrlDecoder();
            var header = AuthorityJson.object(decoder.decode(parts[0]));
            var claims = AuthorityJson.object(decoder.decode(parts[1]));
            assertEquals("RS256", AuthorityJson.text(header, "alg"));
            assertEquals("gigzlk-service-assertion+jwt", AuthorityJson.text(header, "typ"));
            assertEquals("operations-test", AuthorityJson.text(header, "kid"));
            assertEquals("urn:gigzlk:local:service:operations", AuthorityJson.text(claims, "iss"));
            assertEquals("urn:gigzlk:local:service:operations", AuthorityJson.text(claims, "sub"));
            assertEquals(i < 2 ? "urn:gigzlk:local:auth" : "urn:gigzlk:local:contract", AuthorityJson.text(claims, "aud"));
            assertTrue(AuthorityJson.text(claims, "jti").matches("[0-9a-f]{32}"));
            assertTrue(ids.add(AuthorityJson.text(claims, "jti")));
            assertEquals(30, claims.get("exp").longValue() - claims.get("iat").longValue());
            var verifier = Signature.getInstance("SHA256withRSA"); verifier.initVerify(keys.getPublic());
            verifier.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
            assertTrue(verifier.verify(decoder.decode(parts[2])));
        }
        assertEquals(4, requests.get());
    }

    @ParameterizedTest @CsvSource({"401,SESSION_INVALID,SESSION_INVALID", "401,SERVICE_AUTH_INVALID,SERVICE_AUTH_INVALID",
            "403,SERVICE_ACCESS_DENIED,SERVICE_ACCESS_DENIED", "503,AUTH_UNAVAILABLE,AUTH_UNAVAILABLE",
            "401,UNKNOWN,AUTH_UNAVAILABLE", "403,SESSION_INVALID,AUTH_UNAVAILABLE", "500,SESSION_INVALID,AUTH_UNAVAILABLE"})
    void authFailureKindsRemainDistinct(int httpStatus, String code, AuthorityClientException.Kind expected) {
        status = httpStatus; responseBody.set("{\"code\":\"" + code + "\",\"message\":\"" + USER_TOKEN + "\"}");
        try (var client = auth()) { failure(expected, () -> client.check(USER_TOKEN)); }
        assertEquals(1, requests.get());
    }

    @ParameterizedTest @CsvSource({"401,SERVICE_AUTH_INVALID,SERVICE_AUTH_INVALID", "403,SERVICE_ACCESS_DENIED,SERVICE_ACCESS_DENIED",
            "404,ASSIGNMENT_NOT_FOUND,ASSIGNMENT_NOT_FOUND", "503,CONTRACT_UNAVAILABLE,CONTRACT_UNAVAILABLE",
            "404,OTHER,CONTRACT_UNAVAILABLE", "401,SESSION_INVALID,CONTRACT_UNAVAILABLE"})
    void contractFailureKindsRemainDistinct(int httpStatus, String code, AuthorityClientException.Kind expected) {
        status = httpStatus; responseBody.set("{\"code\":\"" + code + "\"}");
        try (var client = assignments()) { failure(expected, () -> client.lookup(ASSIGNMENT)); }
        assertEquals(1, requests.get());
    }

    @ParameterizedTest @ValueSource(strings = {"wrong-account", "wrong-session", "wrong-audience", "expired", "unknown-method", "extra", "duplicate", "trailing", "missing"})
    void malformedSessionResponsesFailClosed(String mutation) {
        String body = session();
        body = switch (mutation) {
            case "wrong-account" -> body.replace(WORKER, "not-a-uuid");
            case "wrong-session" -> body.replace(SESSION, "not-a-uuid");
            case "wrong-audience" -> body.replace("marketplace", "admin");
            case "expired" -> body.replaceAll("\\\"sessionExpiresAt\\\":\\\"[^\\\"]+\\\"", "\"sessionExpiresAt\":\"2000-01-01T00:00:00Z\"");
            case "unknown-method" -> body.replace("PASSWORD", "UNKNOWN");
            case "extra" -> body.replace("{", "{\"unexpected\":true,");
            case "duplicate" -> body.replace("{", "{\"status\":\"INACTIVE\",");
            case "trailing" -> body + "{}";
            default -> "{}";
        };
        responseBody.set(body);
        try (var client = auth()) { failure(AUTH_UNAVAILABLE, () -> client.check(USER_TOKEN)); }
    }

    @ParameterizedTest @ValueSource(strings = {"assignment", "contract", "same-participant", "state", "fraction", "zero", "unsafe", "string", "duplicate", "extra", "missing"})
    void inconsistentAssignmentResponsesFailClosed(String mutation) {
        String body = switch (mutation) {
            case "assignment" -> assignment().replace(ASSIGNMENT.toString(), UUID.randomUUID().toString());
            case "contract" -> assignment().replace(CONTRACT, "not-a-uuid");
            case "same-participant" -> assignment().replace(PUBLISHER, WORKER);
            case "state" -> assignment().replace("CONTRACT_ACCEPTED", "CANCELLED");
            case "fraction" -> assignment().replace("\"revision\":7", "\"revision\":1.5");
            case "zero" -> assignment().replace("\"acceptedContractRevision\":2", "\"acceptedContractRevision\":0");
            case "unsafe" -> assignment().replace("\"revision\":7", "\"revision\":9007199254740992");
            case "string" -> assignment().replace("\"revision\":7", "\"revision\":\"7\"");
            case "duplicate" -> assignment().replace("{", "{\"revision\":1,");
            case "extra" -> assignment().replace("{", "{\"permission\":true,");
            default -> "{}";
        };
        responseBody.set(body);
        try (var client = assignments()) { failure(CONTRACT_UNAVAILABLE, () -> client.lookup(ASSIGNMENT)); }
    }

    @Test void oversizedChunkedResponsesAreRejected() {
        chunked = true; responseBody.set(" ".repeat(8193));
        try (var client = auth()) { failure(AUTH_UNAVAILABLE, () -> client.check(USER_TOKEN)); }
    }
    @Test void responseBodyHasTheSameBoundedDeadlineAsHeaders() throws Exception {
        // No RSA/JIT/network scheduling or sleep races: headers and a partial body
        // arrive, but body completion is withheld past the exact transport budget.
        var transport = mock(HttpClient.class);
        @SuppressWarnings("unchecked")
        CompletableFuture<HttpResponse<byte[]>> response = mock(CompletableFuture.class);
        var pendingBody = new AtomicReference<java.util.concurrent.CompletionStage<byte[]>>();
        when(transport.sendAsync(any(HttpRequest.class), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<byte[]>>any()))
            .thenAnswer(invocation -> {
                HttpRequest request = invocation.getArgument(0);
                assertEquals(Duration.ofMillis(200), request.timeout().orElseThrow());
                HttpResponse.BodyHandler<byte[]> handler = invocation.getArgument(1);
                var info = mock(HttpResponse.ResponseInfo.class);
                when(info.headers()).thenReturn(HttpHeaders.of(java.util.Map.of(
                    "Content-Type", List.of("application/json"), "Cache-Control", List.of("no-store")), (a, b) -> true));
                var subscriber = handler.apply(info);
                subscriber.onSubscribe(mock(Flow.Subscription.class));
                subscriber.onNext(List.of(ByteBuffer.wrap("{".getBytes(StandardCharsets.UTF_8))));
                pendingBody.set(subscriber.getBody());
                assertFalse(pendingBody.get().toCompletableFuture().isDone());
                return response;
            });
        when(response.get(200, TimeUnit.MILLISECONDS)).thenThrow(new TimeoutException("synthetic withheld body"));
        try (var http = new AuthorityHttp(Duration.ofMillis(200), transport)) {
            assertThrows(TimeoutException.class, () -> http.send(endpoint("/"), "synthetic-proof", null));
            assertNotNull(pendingBody.get());
            assertFalse(pendingBody.get().toCompletableFuture().isDone());
            verify(response).get(200, TimeUnit.MILLISECONDS);
            verify(response).cancel(true);
            verify(transport, times(1)).sendAsync(any(HttpRequest.class), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<byte[]>>any());
        }
        verify(transport).shutdownNow();
    }
    @Test void slowHeadersFailWithoutApplicationRetry() {
        delayHeaders = 1000;
        try (var client = auth(Duration.ofMillis(200))) { failure(AUTH_UNAVAILABLE, () -> client.check(USER_TOKEN)); }
        assertEquals(1, requests.get());
    }
    @Test void redirectsAreNotFollowed() {
        status = 302; responseBody.set("{}");
        try (var client = auth()) { failure(AUTH_UNAVAILABLE, () -> client.check(USER_TOKEN)); }
        assertEquals(1, requests.get());
    }
    @ParameterizedTest @ValueSource(strings = {"type", "encoding", "cache"})
    void invalidResponseMetadataFailsClosed(String mutation) {
        if (mutation.equals("type")) contentType = "text/html";
        if (mutation.equals("encoding")) encoding = "gzip";
        if (mutation.equals("cache")) cacheControl = null;
        try (var client = auth()) { failure(AUTH_UNAVAILABLE, () -> client.check(USER_TOKEN)); }
    }
    @Test void invalidInputDoesNotContactDependency() {
        try (var client = auth()) {
            failure(SESSION_INVALID, () -> client.check(null)); failure(SESSION_INVALID, () -> client.check("bad\r\nproof"));
        }
        assertEquals(0, requests.get());
    }
    @Test void networkFailureIsUnavailableNotInvalidSession() {
        int port = server.getAddress().getPort(); server.stop(0);
        try (var client = new AuthSessionClient(URI.create("http://127.0.0.1:" + port + "/internal/v1/auth/session/check"), signer("urn:gigzlk:local:auth"), CLOCK, Duration.ofMillis(200))) {
            failure(AUTH_UNAVAILABLE, () -> client.check(USER_TOKEN));
        }
    }
    @ParameterizedTest @ValueSource(strings = {"http://example.com/internal/v1/auth/session/check", "https://user:pass@example.com/internal/v1/auth/session/check",
            "https://example.com/internal/v1/auth/session/check?token=secret", "https://example.com/internal/v1/auth/session/check#fragment",
            "https://example.com/wrong", "https://example.com/internal/v1/auth/%73ession/check",
            "http://127.0.0.1:0/internal/v1/auth/session/check", "https://example.com:65536/internal/v1/auth/session/check"})
    void unsafeOrAmbiguousEndpointsAreRejected(String value) {
        assertThrows(IllegalArgumentException.class, () -> new AuthSessionClient(URI.create(value), signer("urn:gigzlk:local:auth"), CLOCK, Duration.ofSeconds(2)));
    }
}
