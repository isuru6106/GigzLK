package lk.gigzlk.dispute;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DisputeHttpSecurityTest {

    @LocalServerPort
    private int port;

    private final HttpClient client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(5))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build();

    @ParameterizedTest
    @ValueSource(strings = {
        "/actuator/health/liveness",
        "/actuator/health/readiness"
    })
    void healthProbesReturnMinimalStatus(String path) throws Exception {
        var response = send("GET", path, null);

        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(response.body()).isEqualTo("{\"status\":\"UP\"}");
        assertNoLoginOrSession(response);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "/",
        "/api/v1/disputes",
        "/internal/v1/disputes",
        "/actuator",
        "/actuator/health",
        "/actuator/env",
        "/actuator/metrics",
        "/login",
        "/error",
        "/actuator/health/liveness/extra"
    })
    void otherPathsAreDenied(String path) throws Exception {
        var response = send("GET", path, null);

        assertThat(response.statusCode()).isEqualTo(403);
        assertThat(response.body()).isEmpty();
        assertNoLoginOrSession(response);
    }

    @ParameterizedTest
    @ValueSource(strings = {"POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"})
    void healthAllowlistDoesNotPermitOtherMethods(String method) throws Exception {
        var response = send(method, "/actuator/health/liveness", null);

        assertThat(response.statusCode()).isEqualTo(403);
        assertNoLoginOrSession(response);
    }

    @Test
    void suppliedBearerTokenDoesNotEnableAccess() throws Exception {
        var response = send(
            "GET", "/api/v1/disputes", "Bearer synthetic-invalid-token"
        );

        assertThat(response.statusCode()).isEqualTo(403);
        assertNoLoginOrSession(response);
    }

    @Test
    void suppliedBasicCredentialsDoNotEnableAccess() throws Exception {
        var response = send(
            "GET", "/api/v1/disputes", "Basic dXNlcjpwYXNzd29yZA=="
        );

        assertThat(response.statusCode()).isEqualTo(403);
        assertNoLoginOrSession(response);
    }

    private HttpResponse<String> send(
        String method, String path, String authorization
    ) throws Exception {
        var builder = HttpRequest.newBuilder()
            .uri(URI.create("http://127.0.0.1:" + port + path))
            .timeout(Duration.ofSeconds(10))
            .method(method, HttpRequest.BodyPublishers.noBody());

        if (authorization != null) {
            builder.header("Authorization", authorization);
        }

        return client.send(
            builder.build(), HttpResponse.BodyHandlers.ofString()
        );
    }

    private void assertNoLoginOrSession(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        assertThat(response.headers().allValues("Location")).isEmpty();
        assertThat(response.headers().allValues("WWW-Authenticate")).isEmpty();
        assertThat(response.headers().firstValue("Cache-Control"))
            .hasValueSatisfying(value -> assertThat(value).contains("no-store"));
    }
}
