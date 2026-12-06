package lk.gigzlk.operations.authority;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import static lk.gigzlk.operations.authority.AuthorityClientException.Kind.*;

/** Immutable acceptance context is not funding, readiness or action authority. No cache or listing. */
public final class AssignmentContextClient implements AutoCloseable {
    private final URI base;
    private final ServiceAssertionSigner signer;
    private final Clock clock;
    private final AuthorityHttp http;

    public record Assignment(UUID assignmentId, UUID contractId, UUID workerAccountId, UUID publisherAccountId,
                             String state, long revision, long acceptedContractRevision, Instant checkedAt) {}

    public AssignmentContextClient(URI base, ServiceAssertionSigner signer, Clock clock, Duration timeout) {
        this.base = AuthorityHttp.endpoint(base, "/internal/v1/contracts/assignments/");
        this.signer = Objects.requireNonNull(signer);
        this.clock = Objects.requireNonNull(clock);
        this.http = new AuthorityHttp(timeout);
    }

    public Assignment lookup(UUID assignmentId) {
        Objects.requireNonNull(assignmentId, "assignmentId required");
        try {
            var response = http.send(base.resolve(assignmentId.toString()), signer.issue(), null);
            var body = AuthorityJson.object(response.body());
            if (response.statusCode() != 200) {
                var code = AuthorityJson.text(body, "code");
                if (response.statusCode() == 401 && code.equals("SERVICE_AUTH_INVALID")) throw new AuthorityClientException(SERVICE_AUTH_INVALID);
                if (response.statusCode() == 403 && code.equals("SERVICE_ACCESS_DENIED")) throw new AuthorityClientException(SERVICE_ACCESS_DENIED);
                if (response.statusCode() == 404 && code.equals("ASSIGNMENT_NOT_FOUND")) throw new AuthorityClientException(ASSIGNMENT_NOT_FOUND);
                throw new AuthorityClientException(CONTRACT_UNAVAILABLE);
            }
            AuthorityJson.fields(body, "assignmentId", "contractId", "workerAccountId", "publisherAccountId",
                    "state", "revision", "acceptedContractRevision");
            var actual = UUID.fromString(AuthorityJson.uuid(body, "assignmentId"));
            var contract = UUID.fromString(AuthorityJson.uuid(body, "contractId"));
            var worker = UUID.fromString(AuthorityJson.uuid(body, "workerAccountId"));
            var publisher = UUID.fromString(AuthorityJson.uuid(body, "publisherAccountId"));
            var state = AuthorityJson.text(body, "state");
            if (!actual.equals(assignmentId) || worker.equals(publisher) || !state.equals("CONTRACT_ACCEPTED"))
                throw new AuthorityClientException(CONTRACT_UNAVAILABLE);
            return new Assignment(actual, contract, worker, publisher, state,
                    AuthorityJson.revision(body, "revision"), AuthorityJson.revision(body, "acceptedContractRevision"), clock.instant());
        } catch (AuthorityClientException known) { throw known; }
        catch (Exception ignored) { throw new AuthorityClientException(CONTRACT_UNAVAILABLE); }
    }

    @Override public void close() { http.close(); }
}
