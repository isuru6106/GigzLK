package lk.gigzlk.dispute;

import static org.junit.jupiter.api.Assertions.*;
import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.json.JsonMapper;

/** Synthetic owner policy/HTTP fixtures, not real Auth/Contract acceptance. */
class DisputeMembershipInputsTest {
    static final JsonMapper JSON = JsonMapper.builder().build();
    static final KeyPair KEY;
    static { try { var generator = KeyPairGenerator.getInstance("RSA"); generator.initialize(2048); KEY = generator.generateKeyPair(); }
        catch (Exception e) { throw new ExceptionInInitializerError(e); } }
    static DisputeMembershipInputs.Context context() {
        UUID worker = UUID.randomUUID();
        return new DisputeMembershipInputs.Context(worker, UUID.randomUUID(), Instant.now().plusSeconds(10),
                UUID.randomUUID(), 1, worker, UUID.randomUUID());
    }
    static final class Fixture implements AutoCloseable {
        final AtomicBoolean active = new AtomicBoolean(true);
        final AtomicInteger requests = new AtomicInteger();
        final Set<String> assertions = java.util.concurrent.ConcurrentHashMap.newKeySet();
        final List<DisputeMembershipInputs.ReadBinding> reads = new java.util.concurrent.CopyOnWriteArrayList<>();
        final HttpServer server;
        final DisputeMembershipInputs.Context c = context();
        final DisputeMembershipInputs.Settings settings;
        final DisputeMembershipInputs.Policy policy = new DisputeMembershipInputs.Policy() {
            public void assertCurrent() { if (!active.get()) throw new DisputeMembershipInputs.Unavailable(); }
            public void requireRead(DisputeMembershipInputs.ReadBinding b) { reads.add(b); }
        };
        Fixture(String mode) throws Exception {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", exchange -> {
                requests.incrementAndGet();
                try {
                    String token = exchange.getRequestHeaders().getFirst("Authorization").substring(7);
                    String[] jwt = token.split("\\.");
                    Signature signature = Signature.getInstance("SHA256withRSA"); signature.initVerify(KEY.getPublic());
                    signature.update((jwt[0] + "." + jwt[1]).getBytes(StandardCharsets.US_ASCII));
                    if (!signature.verify(Base64.getUrlDecoder().decode(jwt[2])) || !assertions.add(token)) throw new Exception("invalid fixture assertion");
                    var claims = JSON.readTree(Base64.getUrlDecoder().decode(jwt[1]));
                    boolean auth = exchange.getRequestMethod().equals("POST");
                    if (!claims.path("aud").asString().equals(auth ? "synthetic-auth" : "synthetic-contract")) throw new Exception("audience");
                    Object response;
                    if (auth) {
                        if (!exchange.getRequestURI().getPath().equals("/internal/v1/auth/session/check")) throw new Exception("path");
                        if (!JSON.readTree(exchange.getRequestBody().readAllBytes()).path("accessToken").asString().equals("synthetic-access")) throw new Exception("token");
                        response = Map.of("status", "ACTIVE", "accountId", mode.equals("wrong-session") ? UUID.randomUUID().toString() : c.accountId().toString(),
                                "sessionId", c.sessionId().toString(), "sessionExpiresAt", c.validUntil().plusSeconds(10).toString(),
                                "audience", "marketplace", "authenticationMethods", List.of("PASSWORD"));
                    } else {
                        if (!exchange.getRequestURI().getPath().equals("/internal/contracts/assignments/" + c.assignmentId() + "/membership")
                                || !exchange.getRequestHeaders().getFirst("X-Contract-Revision").equals("1")) throw new Exception("binding");
                        response = Map.of("assignmentId", mode.equals("wrong-assignment") ? UUID.randomUUID().toString() : c.assignmentId().toString(),
                                "contractRevision", mode.equals("wrong-revision") ? 2 : 1,
                                "fields", mode.equals("eligible") ? Map.of("eligible", true) : Map.of("participantAccountIds",
                                mode.equals("foreign") ? List.of(UUID.randomUUID().toString()) : mode.equals("duplicate") ? List.of(c.accountId().toString(), c.accountId().toString()) : List.of(c.workerAccountId().toString(), c.publisherAccountId().toString())));
                    }
                    byte[] bytes = mode.equals("oversized") ? new byte[8193] : mode.equals("duplicate-json") ? "{\"a\":1,\"a\":2}".getBytes(StandardCharsets.UTF_8) : JSON.writeValueAsBytes(response);
                    exchange.getResponseHeaders().add("Content-Type", "application/json");
                    exchange.getResponseHeaders().add("Cache-Control", "no-store");
                    if (mode.equals("redirect")) exchange.getResponseHeaders().add("Location", "/elsewhere");
                    if (mode.equals("revoke")) active.set(false);
                    exchange.sendResponseHeaders(mode.equals("redirect") ? 302 : mode.equals("denied") ? 403 : 200, bytes.length);
                    exchange.getResponseBody().write(bytes);
                } catch (Exception e) { exchange.sendResponseHeaders(500, -1); }
                finally { exchange.close(); }
            });
            server.start();
            URI origin = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
            settings = new DisputeMembershipInputs.Settings("REVIEWED_NON_PRODUCTION", Set.of("test"), origin, origin, true,
                    "synthetic-service", "synthetic-service", "synthetic-key", KEY.getPrivate(), "synthetic-auth", "synthetic-contract", 2000);
        }
        public void close() { server.stop(0); }
    }
    @Test void exactMembershipFactsRequireTwoCurrentSessionChecksAndSupplyNoCasePermission() throws Exception {
        try (var f = new Fixture("valid"); var client = new DisputeMembershipInputs(f.settings, f.policy)) {
            var facts = client.read(f.c, "synthetic-access");
            assertEquals(Set.of(f.c.workerAccountId(), f.c.publisherAccountId()), facts.participantAccountIds());
            assertEquals(f.c.accountId(), facts.checkedAccountId()); assertEquals(3, f.requests.get());
            assertTrue(f.reads.stream().anyMatch(b -> b.action().equals("READ_ASSIGNMENT_MEMBERSHIP") && b.resource().equals(f.c.assignmentId().toString())));
            assertThrows(UnsupportedOperationException.class, () -> facts.participantAccountIds().clear());
            assertThrows(DisputeAuthorization.UnavailableException.class, () -> new DisputeHttpAuthority().resolve(null));
        }
    }
    @ParameterizedTest @ValueSource(strings = {"wrong-session", "wrong-assignment", "wrong-revision", "foreign", "duplicate", "eligible", "oversized", "duplicate-json", "redirect", "denied", "revoke"})
    void malformedDeniedOrChangedResponsesNeverSupplyFacts(String mode) throws Exception {
        try (var f = new Fixture(mode); var client = new DisputeMembershipInputs(f.settings, f.policy)) {
            assertThrows(DisputeMembershipInputs.Unavailable.class, () -> client.read(f.c, "synthetic-access"));
        }
    }
    @Test void deferredSigningRevocationPreventsDispatch() throws Exception {
        try (var f = new Fixture("valid")) {
            var deferred = new CompletableFuture<String>();
            try (var client = new DisputeMembershipInputs(f.settings, f.policy, aud -> { f.active.set(false); return deferred; })) {
                deferred.complete("synthetic.payload.signature");
                assertThrows(DisputeMembershipInputs.Unavailable.class, () -> client.read(f.c, "synthetic-access"));
                assertEquals(0, f.requests.get());
            }
        }
    }
    @Test void expiredContextAndForeignAccountNeverDispatch() throws Exception {
        try (var f = new Fixture("valid"); var client = new DisputeMembershipInputs(f.settings, f.policy)) {
            var c = f.c;
            assertThrows(DisputeMembershipInputs.Unavailable.class, () -> client.read(new DisputeMembershipInputs.Context(c.accountId(), c.sessionId(), Instant.EPOCH, c.assignmentId(), 1, c.workerAccountId(), c.publisherAccountId()), "synthetic-access"));
            assertThrows(DisputeMembershipInputs.Unavailable.class, () -> client.read(new DisputeMembershipInputs.Context(UUID.randomUUID(), c.sessionId(), c.validUntil(), c.assignmentId(), 1, c.workerAccountId(), c.publisherAccountId()), "synthetic-access"));
            assertEquals(0, f.requests.get());
        }
    }
    @Test void omittedAndProductionProfilesCannotConstructClient() throws Exception {
        try (var f = new Fixture("valid")) {
            var s = f.settings;
            for (String p : List.of("DISABLED", "invalid")) assertThrows(IllegalArgumentException.class, () -> new DisputeMembershipInputs(new DisputeMembershipInputs.Settings(p, Set.of("test"), s.authOrigin(), s.contractOrigin(), true, s.issuer(), s.subject(), s.keyId(), s.key(), s.authAudience(), s.contractAudience(), 2000), f.policy));
            assertThrows(IllegalArgumentException.class, () -> new DisputeMembershipInputs(new DisputeMembershipInputs.Settings(s.profile(), Set.of("production"), s.authOrigin(), s.contractOrigin(), true, s.issuer(), s.subject(), s.keyId(), s.key(), s.authAudience(), s.contractAudience(), 2000), f.policy));
        }
    }
}
