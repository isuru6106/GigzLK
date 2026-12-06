package lk.gigzlk.operations;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;

import static org.junit.jupiter.api.Assertions.*;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class OperationsHttpTests {

    @Autowired
    private lk.gigzlk.operations.scheduling.ScheduleReadAuthorization readAuthorization;

    @Test
    void runtimeScheduleReadAuthorityRemainsUnavailable() {
        assertInstanceOf(lk.gigzlk.operations.scheduling.UnavailableScheduleReadAuthorization.class, readAuthorization);
    }

    @Value("${local.server.port}")
    private int port;

    private final HttpClient client = HttpClient.newBuilder()
        .followRedirects(HttpClient.Redirect.NEVER)
        .build();

    @Test
    void livenessIsPublicAndMinimal() throws Exception {
        var response = get("/actuator/health/liveness", null);

        assertEquals(200, response.statusCode());
        assertEquals("{\"status\":\"UP\"}", response.body());
        assertTrue(response.headers().allValues("set-cookie").isEmpty());
    }

    @Test
    void readinessIsPublicAndMinimal() throws Exception {
        var response = get("/actuator/health/readiness", null);

        assertEquals(200, response.statusCode());
        assertEquals("{\"status\":\"UP\"}", response.body());
    }

    @Test
    void applicationAccessIsDeniedWithoutRedirectOrSession() throws Exception {
        var response = get("/api/v1/operations", null);

        assertEquals(403, response.statusCode());
        assertTrue(response.headers().firstValue("location").isEmpty());
        assertTrue(response.headers().allValues("set-cookie").isEmpty());
    }

    @Test
    void suppliedBearerCredentialDoesNotEnableAccess() throws Exception {
        var response = get(
            "/api/v1/operations",
            "Bearer synthetic-untrusted-credential"
        );

        assertEquals(403, response.statusCode());
    }

    @Test
    void aggregateHealthEndpointIsDenied() throws Exception {
        assertEquals(403, get("/actuator/health", null).statusCode());
    }

    @Test
    void healthPostIsDenied() throws Exception {
        var request = HttpRequest.newBuilder(uri("/actuator/health/liveness"))
            .POST(HttpRequest.BodyPublishers.noBody())
            .build();

        var response = client.send(
            request,
            HttpResponse.BodyHandlers.ofString()
        );

        assertEquals(403, response.statusCode());
    }

    private HttpResponse<String> get(
        String path,
        String authorization
    ) throws Exception {
        var builder = HttpRequest.newBuilder(uri(path)).GET();

        if (authorization != null) {
            builder.header("Authorization", authorization);
        }

        return client.send(
            builder.build(),
            HttpResponse.BodyHandlers.ofString()
        );
    }

    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }
}
