package lk.gigzlk.dispute;
import java.net.URI;
import java.net.http.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.*;
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("persistence")
class DisputeHttpTransportIT {
 @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping mappings;
 @Autowired JdbcTemplate jdbc;
 @LocalServerPort int port;
 @Test void controllerIsActuallyMountedInPersistenceProfile(){assertThat(mappings.getHandlerMethods().values().stream().filter(h->h.getBeanType()==DisputeHttpController.class).count()).isEqualTo(10);}
 @Test void normalHttpRejectsForgedAuthorityWithoutMutation()throws Exception{long before=jdbc.queryForObject("SELECT count(*) FROM dispute.dispute_case",Long.class);var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+"/api/v1/disputes")).header("Authorization","Bearer synthetic-invalid").header("Idempotency-Key",UUID.randomUUID().toString()).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString("{\"actorId\":\"admin\",\"assignmentId\":\"forged\"}")).build();var result=HttpClient.newHttpClient().send(request,HttpResponse.BodyHandlers.ofString());assertThat(result.statusCode()).isEqualTo(403);assertThat(result.headers().firstValue("Cache-Control")).contains("no-store");assertThat(jdbc.queryForObject("SELECT count(*) FROM dispute.dispute_case",Long.class)).isEqualTo(before);}
}
