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

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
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

    @Test void replacementEndpointsRemainDeniedAtTheExistingSecurityBoundary() throws Exception {
        String id="00000000-0000-4000-8000-000000000001";
        for(var path:new String[]{"/internal/v1/operations/assignments/"+id+"/replacements",
                "/internal/v1/operations/replacements/"+id+"/offers",
                "/internal/v1/operations/replacement-offers/"+id+"/dispatch",
                "/internal/v1/operations/replacement-offers/"+id+"/accept",
                "/internal/v1/operations/replacement-offers/"+id+"/reject",
                "/internal/v1/operations/replacement-offers/"+id+"/expire",
                "/internal/v1/operations/replacements/"+id+"/handoff/dispatch",
                "/internal/v1/operations/replacements/"+id+"/handoff/reconcile"}) {
            var request=HttpRequest.newBuilder(uri(path)).header("Content-Type","application/json")
                .header("Authorization","Bearer untrusted").POST(HttpRequest.BodyPublishers.ofString("{}")).build();
            var response=client.send(request,HttpResponse.BodyHandlers.ofString());
            assertEquals(403,response.statusCode());
        }
        assertEquals(403,get("/internal/v1/operations/replacements/"+id,"Bearer untrusted").statusCode());
    }

    @Test void deferredMutationTransportsAreMountedButRuntimeAuthorityDenies() throws Exception {
        for(var path:new String[]{"/internal/v1/operations/schedules/00000000-0000-0000-0000-000000000001/attendance/check-in",
                "/internal/v1/operations/schedules/00000000-0000-0000-0000-000000000001/attendance/check-out",
                "/internal/v1/operations/assignments/00000000-0000-0000-0000-000000000001/emergencies"}) {
            var request=HttpRequest.newBuilder(uri(path)).header("Content-Type","application/json")
                    .header("Authorization","Bearer untrusted").POST(HttpRequest.BodyPublishers.ofString("{}")).build();
            var response=client.send(request,HttpResponse.BodyHandlers.ofString());
            assertEquals(503,response.statusCode());assertTrue(response.body().contains("OPS_MUTATION_UNAVAILABLE"));
            assertTrue(response.headers().allValues("set-cookie").isEmpty());
        }
    }

    @Test
    void mountedScheduleListingRequiresIndependentInboundAdmission() throws Exception {
        var response = get("/internal/v1/operations/assignments/00000000-0000-0000-0000-000000000001/schedules"
                + "?from=2026-12-11T00:00:00Z&until=2026-12-12T00:00:00Z", "Bearer untrusted");
        assertEquals(401, response.statusCode());
        assertTrue(response.body().contains("SERVICE_AUTH_INVALID"));
        assertTrue(response.headers().firstValue("cache-control").orElse("").contains("no-store"));
        assertTrue(response.headers().allValues("set-cookie").isEmpty());
    }

    @Test
    void mountingReadTransportDoesNotEnableAttendanceOrOtherMutations() throws Exception {
        for (var path : new String[] {"/internal/v1/operations/schedules", "/internal/v1/operations/attendance",
                "/internal/v1/operations/emergencies", "/internal/v1/operations/reviews"}) {
            var request = HttpRequest.newBuilder(uri(path)).POST(HttpRequest.BodyPublishers.ofString("{}"))
                    .header("Content-Type", "application/json").build();
            assertEquals(403, client.send(request, HttpResponse.BodyHandlers.ofString()).statusCode());
        }
    }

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
