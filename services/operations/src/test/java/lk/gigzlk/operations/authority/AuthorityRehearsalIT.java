package lk.gigzlk.operations.authority;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import tools.jackson.databind.JsonNode;
import lk.gigzlk.operations.scheduling.InboundScheduleReadVerifier;
import lk.gigzlk.operations.scheduling.RequestBoundScheduleReadAuthorization;
import lk.gigzlk.operations.scheduling.ScheduleListQuery;
import lk.gigzlk.operations.scheduling.ScheduleReadPolicy;
import lk.gigzlk.operations.scheduling.ScheduleReadService;
import lk.gigzlk.operations.scheduling.ScheduleSummary;
import lk.gigzlk.operations.scheduling.ScheduleSummaryRepository;
import lk.gigzlk.operations.scheduling.WorkSchedule;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static lk.gigzlk.operations.authority.AuthorityClientException.Kind.*;

/** Opt-in only: the dedicated runner owns the databases, key files and service hosts. */
class AuthorityRehearsalIT {
    @Test @Timeout(120)
    void javaClientsUseRealReceiversAndPersistentSessionAndReplayState() throws Exception {
        String filename = System.getenv("OPERATIONS_AUTHORITY_REHEARSAL_FILE");
        assertNotNull(filename, "Use infrastructure/member3/operations-authority-rehearsal.cjs");
        byte[] bytes;
        try (var stream = Files.newInputStream(Path.of(filename))) { bytes = stream.readNBytes(8193); }
        assertTrue(bytes.length <= 8192);
        var fixture = AuthorityJson.object(bytes);
        assertEquals("isolated-operations-authority-rehearsal-v1", AuthorityJson.text(fixture, "purpose"));
        var configuration = fixture.get("configuration");
        var env = new HashMap<String, String>();
        for (String name : List.of("OPERATIONS_AUTH_SESSION_CHECK_URL", "OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL",
                "OPERATIONS_SERVICE_ASSERTION_ISSUER", "OPERATIONS_SERVICE_ASSERTION_SUBJECT",
                "OPERATIONS_SERVICE_ASSERTION_AUDIENCE", "OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE",
                "OPERATIONS_SERVICE_ASSERTION_KEY_ID", "OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE"))
            env.put(name, AuthorityJson.text(configuration, name));
        var authUri = URI.create(env.get("OPERATIONS_AUTH_SESSION_CHECK_URL"));
        var contractBase = URI.create(env.get("OPERATIONS_CONTRACT_ASSIGNMENT_BASE_URL"));
        var controlUri = URI.create(AuthorityJson.text(fixture, "controlUrl"));
        for (var uri : List.of(authUri, contractBase, controlUri)) {
            assertEquals("http", uri.getScheme()); assertEquals("127.0.0.1", uri.getHost());
        }
        String accessToken = AuthorityJson.text(fixture, "accessToken");
        UUID assignmentId = UUID.fromString(AuthorityJson.uuid(fixture, "assignmentId"));
        env.put("OPERATIONS_RUNTIME_PROFILE","REVIEWED_NON_PRODUCTION");env.put("SPRING_PROFILES_ACTIVE","test");
        var registrationCurrent=new java.util.concurrent.atomic.AtomicBoolean(true);
        var localPolicy=new ReviewedOperationsComposition.LocalPolicy(){
            public void requireCurrentRegistration(){if(!registrationCurrent.get())throw new org.springframework.security.access.AccessDeniedException("Fixture registration withdrawn");}
            public void requireAssignmentRead(lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal p,UUID id){assertEquals(assignmentId,id);}
            public void requireScheduleRead(lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal p,UUID id){requireAssignmentRead(p,id);}
        };
        var deployment=new org.springframework.mock.env.MockEnvironment().withProperty("OPERATIONS_RUNTIME_PROFILE","REVIEWED_NON_PRODUCTION");deployment.setActiveProfiles("test");
        try (var composed=ReviewedOperationsComposition.open(env,deployment,localPolicy);
             var clients = OperationsAuthorityClients.fromEnvironment(env);
             var raw = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).connectTimeout(Duration.ofSeconds(3)).build()) {
            for (int attempt = 0; attempt < 2; attempt++) {
                var session = clients.auth().check(accessToken);
                assertEquals(UUID.fromString(AuthorityJson.uuid(fixture, "worker")), session.accountId());
                assertEquals(UUID.fromString(AuthorityJson.uuid(fixture, "sessionId")), session.sessionId());
                var assignment = clients.assignments().lookup(assignmentId);
                assertEquals(UUID.fromString(AuthorityJson.uuid(fixture, "contractId")), assignment.contractId());
                assertEquals(session.accountId(), assignment.workerAccountId());
                assertEquals(UUID.fromString(AuthorityJson.uuid(fixture, "publisher")), assignment.publisherAccountId());
                assertEquals("CONTRACT_ACCEPTED", assignment.state());
                assertEquals(1, assignment.revision()); assertEquals(1, assignment.acceptedContractRevision());
            }
            pass("Java signatures accepted by both receivers; fresh attempts resolve real persisted context");

            var from = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
            var query = new ScheduleListQuery(assignmentId.toString(), from, from.plusSeconds(3600));
            var schedule = new ScheduleSummary(UUID.randomUUID(), query.assignmentId(), from, query.until(),
                    "Asia/Colombo", WorkSchedule.Status.SCHEDULED, 0);
            var repository = mock(ScheduleSummaryRepository.class);
            when(repository.findOverlapping(query)).thenReturn(List.of(schedule));
            // Inbound caller proof and read policy remain explicit fixtures, not live BFF authority.
            var inbound = new InboundScheduleReadVerifier() {
                @Override public Context verify(ScheduleListQuery target) {
                    assertEquals(query, target);
                    return new Context("synthetic-inbound-bff-fixture", accessToken);
                }
            };
            var readPolicy = new ScheduleReadPolicy() {
                @Override public void requireQuery(Context context, ScheduleListQuery target) {
                    assertEquals(query, target); assertEquals(assignmentId, context.assignment().assignmentId());
                }
                @Override public void requireDisclosure(Context context, ScheduleListQuery target, List<ScheduleSummary> results) {
                    requireQuery(context, target); assertEquals(List.of(schedule), results);
                }
            };
            var admittedWorker=new lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal("synthetic-inbound-bff-fixture",AuthorityJson.uuid(fixture,"worker"));
            var invocation=composed.forInvocation(admittedWorker,accessToken,assignmentId);
            assertEquals(UUID.fromString(AuthorityJson.uuid(fixture,"worker")),invocation.workerLookup().worker(assignmentId.toString()));
            java.util.function.Supplier<ScheduleReadService> read = () -> new ScheduleReadService(invocation.scheduleRead(inbound,readPolicy),repository);
            assertEquals(List.of(schedule), read.get().list(query));
            pass("Request-bound listing composes real Auth/Contract checks with fixture inbound policy and schedule storage");

            String publisherToken=AuthorityJson.text(fixture,"publisherAccessToken");
            var admittedPublisher=new lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal("synthetic-inbound-bff-fixture",AuthorityJson.uuid(fixture,"publisher"));
            var publisherInvocation=composed.forInvocation(admittedPublisher,publisherToken,assignmentId);
            try(var executor=java.util.concurrent.Executors.newFixedThreadPool(2)){
                var one=executor.submit(()->invocation.lookup(assignmentId));var two=executor.submit(()->publisherInvocation.lookup(assignmentId));
                assertEquals(assignmentId,one.get(15,TimeUnit.SECONDS).assignmentId());assertEquals(assignmentId,two.get(15,TimeUnit.SECONDS).assignmentId());
            }
            assertThrows(org.springframework.security.access.AccessDeniedException.class,()->composed.forInvocation(admittedWorker,publisherToken,assignmentId).lookup(assignmentId));
            registrationCurrent.set(false);assertThrows(org.springframework.security.access.AccessDeniedException.class,()->invocation.lookup(assignmentId));registrationCurrent.set(true);
            control(raw,controlUri,fixture,"/deny-read");failure(CONTRACT_UNAVAILABLE,()->invocation.lookup(assignmentId));control(raw,controlUri,fixture,"/allow-read");
            pass("Reviewed composition uses native Contract, independent participant/session binding and isolated concurrent invocations; withdrawn lookup grants stay dependency failures");

            var authSigner = signer(env, env.get("OPERATIONS_SERVICE_ASSERTION_AUDIENCE"));
            var contractSigner = signer(env, env.get("OPERATIONS_CONTRACT_SERVICE_ASSERTION_AUDIENCE"));
            var contractUri = contractBase.resolve(assignmentId.toString());
            var authBody = AuthorityJson.MAPPER.writeValueAsBytes(Map.of("accessToken", accessToken));
            var authProof = authSigner.issue();
            var contractProof = contractSigner.issue();
            long replayStarted = System.nanoTime();
            concurrentReplay(raw, authUri, authProof, authBody);
            concurrentReplay(raw, contractUri, contractProof, null);
            control(raw, controlUri, fixture, "/restart");
            assertTrue(System.nanoTime() - replayStarted < Duration.ofSeconds(25).toNanos(),
                    "Replay proof must still be unexpired after receiver recreation");
            error(raw.send(request(authUri, authProof, authBody), HttpResponse.BodyHandlers.ofByteArray()), 401, "SERVICE_AUTH_INVALID");
            error(raw.send(request(contractUri, contractProof, null), HttpResponse.BodyHandlers.ofByteArray()), 401, "SERVICE_AUTH_INVALID");
            clients.auth().check(accessToken); clients.assignments().lookup(assignmentId);
            pass("Concurrent Java assertion replay admits one request and remains rejected after receiver recreation");

            try (var wrongAuth = new AuthSessionClient(authUri, contractSigner, Clock.systemUTC(), Duration.ofSeconds(3));
                 var wrongContract = new AssignmentContextClient(contractBase, authSigner, Clock.systemUTC(), Duration.ofSeconds(3))) {
                failure(SERVICE_AUTH_INVALID, () -> wrongAuth.check(accessToken));
                failure(SERVICE_AUTH_INVALID, () -> wrongContract.lookup(assignmentId));
            }
            var deniedKey = ServiceAssertionSigner.readPkcs8Pem(Files.readString(Path.of(AuthorityJson.text(fixture, "deniedServiceKeyFile")), StandardCharsets.US_ASCII));
            var deniedSigner = new ServiceAssertionSigner(AuthorityJson.text(fixture, "deniedIssuer"), AuthorityJson.text(fixture, "deniedIssuer"),
                    env.get("OPERATIONS_SERVICE_ASSERTION_AUDIENCE"), env.get("OPERATIONS_SERVICE_ASSERTION_KEY_ID"), deniedKey, Clock.systemUTC());
            try (var deniedClient = new AuthSessionClient(authUri, deniedSigner, Clock.systemUTC(), Duration.ofSeconds(3))) {
                failure(SERVICE_ACCESS_DENIED, () -> deniedClient.check(accessToken));
            }
            pass("Receivers reject each other's audiences; Auth distinguishes a registered service without session-check permission");

            failure(SERVICE_ACCESS_DENIED, () -> clients.assignments().lookup(UUID.fromString(AuthorityJson.uuid(fixture, "deniedAssignmentId"))));
            failure(ASSIGNMENT_NOT_FOUND, () -> clients.assignments().lookup(UUID.fromString(AuthorityJson.uuid(fixture, "missingAssignmentId"))));
            pass("Fixture whitelist denies an existing ungranted assignment and distinguishes an authorized missing lookup");

            control(raw, controlUri, fixture, "/revoke");
            failure(SESSION_INVALID, () -> clients.auth().check(accessToken));
            failure(SESSION_INVALID, () -> read.get().list(query));
            assertEquals(assignmentId,publisherInvocation.lookup(assignmentId).assignmentId());
            verify(repository, times(1)).findOverlapping(query);
            control(raw, controlUri, fixture, "/verify-storage");
            pass("Revocation in real Auth persistence invalidates the previously accepted user token; replay receipts are durable");
        }
    }

    private static ServiceAssertionSigner signer(Map<String, String> env, String audience) throws Exception {
        var key = ServiceAssertionSigner.readPkcs8Pem(Files.readString(Path.of(env.get("OPERATIONS_SERVICE_ASSERTION_PRIVATE_KEY_FILE")), StandardCharsets.US_ASCII));
        return new ServiceAssertionSigner(env.get("OPERATIONS_SERVICE_ASSERTION_ISSUER"), env.get("OPERATIONS_SERVICE_ASSERTION_SUBJECT"),
                audience, env.get("OPERATIONS_SERVICE_ASSERTION_KEY_ID"), key, Clock.systemUTC());
    }
    private static HttpRequest request(URI uri, String proof, byte[] body) {
        var builder = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5))
                .header("Authorization", "Bearer " + proof).header("Content-Type", "application/json");
        return (body == null ? builder.GET() : builder.POST(HttpRequest.BodyPublishers.ofByteArray(body))).build();
    }
    private static void concurrentReplay(HttpClient http, URI uri, String proof, byte[] body) throws Exception {
        var first = http.sendAsync(request(uri, proof, body), HttpResponse.BodyHandlers.ofByteArray());
        var second = http.sendAsync(request(uri, proof, body), HttpResponse.BodyHandlers.ofByteArray());
        var a = first.get(10, TimeUnit.SECONDS); var b = second.get(10, TimeUnit.SECONDS);
        assertEquals(List.of(200, 401), java.util.stream.Stream.of(a.statusCode(), b.statusCode()).sorted().toList());
        error(a.statusCode() == 401 ? a : b, 401, "SERVICE_AUTH_INVALID");
    }
    private static void error(HttpResponse<byte[]> response, int status, String code) throws Exception {
        assertEquals(status, response.statusCode());
        assertEquals("no-store", response.headers().firstValue("Cache-Control").orElse(""));
        assertEquals(code, AuthorityJson.text(AuthorityJson.object(response.body()), "code"));
    }
    private static void control(HttpClient http, URI base, JsonNode fixture, String path) throws Exception {
        var request = HttpRequest.newBuilder(base.resolve(path)).timeout(Duration.ofSeconds(10))
                .header("Authorization", "Bearer " + AuthorityJson.text(fixture, "controlToken"))
                .POST(HttpRequest.BodyPublishers.noBody()).build();
        assertEquals(200, http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode());
    }
    private static void failure(AuthorityClientException.Kind kind, org.junit.jupiter.api.function.Executable action) {
        assertEquals(kind, assertThrows(AuthorityClientException.class, action).kind());
    }
    private static void pass(String text) { System.out.println("AUTHORITY REHEARSAL PASS: " + text); }
}
