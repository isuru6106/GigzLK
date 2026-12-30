package lk.gigzlk.reviews;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.access.AccessDeniedException;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ReviewsRuntimeTests {
    @Test void privateSubmissionTransportIsMountedWithPolicyGate() throws Exception {
        var response=request("POST","/internal/v1/reviews/assignments/00000000-0000-0000-0000-000000000001/submissions",true);
        assertEquals(503,response.statusCode());assertTrue(response.body().contains("REVIEW_POLICY_UNAVAILABLE"));
        assertTrue(response.headers().allValues("set-cookie").isEmpty());
    }
    @Value("${local.server.port}") private int port;
    @Autowired private ReviewAuthorization authorization;
    @Autowired private ReviewEligibility eligibility;
    @Autowired private ReviewFoundationQueryService query;
    private final HttpClient client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();

    private HttpResponse<String> request(String method, String path, boolean credential) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .method(method, HttpRequest.BodyPublishers.noBody());
        if (credential) request.header("Authorization", "Bearer synthetic-untrusted-proof");
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }
    @Test void runtimePortsStayUnavailable() {
        assertInstanceOf(UnavailableReviewAuthorization.class, authorization);
        assertInstanceOf(UnavailableReviewEligibility.class, eligibility);
        assertThrows(AccessDeniedException.class, () -> query.read(UUID.randomUUID()));
        assertThrows(AccessDeniedException.class, () -> eligibility.requireEligible(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID()));
    }
    @Test void probesAreMinimalAndDoNotCreateSessions() throws Exception {
        for (var path : new String[]{"/actuator/health/liveness", "/actuator/health/readiness"}) {
            var result = request("GET", path, false);
            assertEquals(200, result.statusCode()); assertEquals("{\"status\":\"UP\"}", result.body());
            assertTrue(result.headers().allValues("set-cookie").isEmpty());
        }
    }
    @Test void businessReadsAndWritesStayDeniedWithOrWithoutBearer() throws Exception {
        for (var path : new String[]{"/api/v1/reviews", "/internal/v1/reviews/00000000-0000-0000-0000-000000000001/ml-source?purpose=sentiment", "/internal/v1/reviews", "/api/v1/reputation", "/internal/v1/reviews/reviewees/00000000-0000-0000-0000-000000000001/private-summary", "/internal/v1/reviews/reviewees/00000000-0000-0000-0000-000000000001/private-reviews"}) {
            for (var method : new String[]{"GET", "POST", "PUT", "DELETE"}) {
                for (boolean credential : new boolean[]{false, true}) {
                    var result = request(method, path, credential);
                    assertEquals(403, result.statusCode());
                    assertTrue(result.headers().firstValue("location").isEmpty());
                    assertTrue(result.headers().allValues("set-cookie").isEmpty());
                }
            }
        }
    }
    @Test void aggregateHealthOtherActuatorEndpointsAndProbeWritesStayDenied() throws Exception {
        assertEquals(403, request("GET", "/actuator/health", false).statusCode());
        assertEquals(403, request("GET", "/actuator/env", true).statusCode());
        assertEquals(403, request("POST", "/actuator/health/liveness", true).statusCode());
    }
}
