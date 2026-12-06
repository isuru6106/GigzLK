package lk.gigzlk.operations.scheduling;

import java.time.Clock;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import lk.gigzlk.operations.authority.AssignmentContextClient;
import lk.gigzlk.operations.authority.AuthSessionClient;
import lk.gigzlk.operations.authority.AuthorityClientException;
import org.springframework.security.access.AccessDeniedException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Explicit, single-use composition for one request. Not a Spring bean.
 * A host must not install this adapter as a singleton or share inbound proof
 * between requests. The runtime's unavailable adapter remains unchanged.
 */
public final class RequestBoundScheduleReadAuthorization implements ScheduleReadAuthorization {
    private static final Logger LOG = LoggerFactory.getLogger(RequestBoundScheduleReadAuthorization.class);
    private final InboundScheduleReadVerifier inbound;
    private final AuthSessionClient auth;
    private final AssignmentContextClient assignments;
    private final ScheduleReadPolicy policy;
    private final Clock clock;
    private boolean used;
    private Attempt attempt;
    private ScheduleReadErrorMapper.Stage failureStage = ScheduleReadErrorMapper.Stage.BEFORE_INBOUND;

    /** Request-local stage for explicit error mapping; not a reusable authorization grant. */
    public synchronized ScheduleReadErrorMapper.Stage failureStage() { return failureStage; }

    public RequestBoundScheduleReadAuthorization(InboundScheduleReadVerifier inbound, AuthSessionClient auth,
            AssignmentContextClient assignments, ScheduleReadPolicy policy, Clock clock) {
        this.inbound = Objects.requireNonNull(inbound);
        this.auth = Objects.requireNonNull(auth);
        this.assignments = Objects.requireNonNull(assignments);
        this.policy = Objects.requireNonNull(policy);
        this.clock = Objects.requireNonNull(clock);
    }

    @Override public synchronized ScheduleVerifiedPrincipal requireAuthorizedQuery(ScheduleListQuery query) {
        if (used) throw denied();
        used = true;
        var context = resolve(query);
        policy.requireQuery(context, query);
        requireLiveSession(context.session());
        attempt = new Attempt(query, context);
        return context.principal();
    }

    @Override public synchronized void requireAuthorizedDisclosure(ScheduleVerifiedPrincipal principal,
            ScheduleListQuery query, List<ScheduleSummary> results) {
        var original = attempt;
        attempt = null; // Both successful and failed disclosure consume the attempt.
        used = true;
        if (original == null || !original.query().equals(query) || !original.context().principal().equals(principal))
            throw denied();
        List<ScheduleSummary> snapshot;
        try { snapshot = List.copyOf(results); }
        catch (RuntimeException invalid) { throw denied(); }
        var current = resolve(query);
        for (var row : snapshot)
            if (row.id() == null || !query.assignmentId().equals(row.assignmentId())) throw new SchedulesNotFoundException();
        if (!current.principal().equals(original.context().principal())
                || !current.session().sessionId().equals(original.context().session().sessionId())
                || !sameBinding(original.context().assignment(), current.assignment())) throw new SchedulesNotFoundException();
        policy.requireDisclosure(current, query, snapshot);
        requireLiveSession(current.session());
    }

    private ScheduleReadPolicy.Context resolve(ScheduleListQuery query) {
        failureStage = ScheduleReadErrorMapper.Stage.BEFORE_INBOUND;
        if (query == null || !query.assignmentId().matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")) throw denied();
        var proof = inbound.verify(query);
        if (proof == null) throw denied();
        failureStage = ScheduleReadErrorMapper.Stage.SERVICE_VERIFIED;
        AuthSessionClient.Session session;
        try { session = auth.check(proof.delegatedAccessToken()); }
        catch (AuthorityClientException failure) {
            if (outboundProofFailure(failure))
                throw dependencyFailure(ScheduleReadDependencyException.Dependency.AUTH, failure);
            throw failure;
        }
        requireLiveSession(session);
        failureStage = ScheduleReadErrorMapper.Stage.SESSION_VERIFIED;
        var assignmentId = UUID.fromString(query.assignmentId());
        AssignmentContextClient.Assignment assignment;
        try { assignment = assignments.lookup(assignmentId); }
        catch (AuthorityClientException failure) {
            if (outboundProofFailure(failure))
                throw dependencyFailure(ScheduleReadDependencyException.Dependency.CONTRACT, failure);
            if (failure.kind() == AuthorityClientException.Kind.ASSIGNMENT_NOT_FOUND)
                throw new SchedulesNotFoundException();
            throw failure;
        }
        if (assignment == null || !assignmentId.equals(assignment.assignmentId()) || assignment.contractId() == null
                || assignment.workerAccountId() == null || assignment.publisherAccountId() == null
                || assignment.workerAccountId().equals(assignment.publisherAccountId())
                || !"CONTRACT_ACCEPTED".equals(assignment.state()) || assignment.revision() < 1
                || assignment.acceptedContractRevision() < 1 || assignment.checkedAt() == null
                || assignment.checkedAt().isAfter(clock.instant())
                || !(session.accountId().equals(assignment.workerAccountId())
                    || session.accountId().equals(assignment.publisherAccountId()))) throw new SchedulesNotFoundException();
        requireLiveSession(session);
        return new ScheduleReadPolicy.Context(new ScheduleVerifiedPrincipal(proof.serviceIdentity(), session.accountId().toString()),
                session, assignment);
    }

    private void requireLiveSession(AuthSessionClient.Session session) {
        var now = clock.instant();
        if (session == null || session.accountId() == null || session.sessionId() == null
                || session.sessionExpiresAt() == null || !session.sessionExpiresAt().isAfter(now)
                || session.checkedAt() == null || session.checkedAt().isAfter(now)) throw denied();
    }

    private static boolean sameBinding(AssignmentContextClient.Assignment before, AssignmentContextClient.Assignment after) {
        return before.assignmentId().equals(after.assignmentId()) && before.contractId().equals(after.contractId())
                && before.workerAccountId().equals(after.workerAccountId()) && before.publisherAccountId().equals(after.publisherAccountId())
                && before.state().equals(after.state()) && before.revision() == after.revision()
                && before.acceptedContractRevision() == after.acceptedContractRevision();
    }

    private static AccessDeniedException denied() { return new AccessDeniedException("Schedule read access denied"); }
    private static boolean outboundProofFailure(AuthorityClientException failure) {
        return failure.kind() == AuthorityClientException.Kind.SERVICE_AUTH_INVALID
                || failure.kind() == AuthorityClientException.Kind.SERVICE_ACCESS_DENIED;
    }
    private static ScheduleReadDependencyException dependencyFailure(ScheduleReadDependencyException.Dependency dependency,
            AuthorityClientException failure) {
        LOG.warn("Schedule-read dependency proof/grant rejected: dependency={} upstreamCode={}", dependency, failure.kind());
        return new ScheduleReadDependencyException(dependency, failure.kind());
    }
    private record Attempt(ScheduleListQuery query, ScheduleReadPolicy.Context context) {}
}
