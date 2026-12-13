package lk.gigzlk.operations.authority;

import java.time.Clock;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import lk.gigzlk.operations.scheduling.*;
import org.springframework.security.access.AccessDeniedException;

/**
 * Explicit host composition for reviewed Operations Auth and Contract lookup only. No accepting
 * inbound verifier, mutation permission, completion or handoff transport is supplied.
 */
public final class ReviewedOperationsComposition implements AutoCloseable {
  public interface LocalPolicy {
    void requireCurrentRegistration();

    void requireAssignmentRead(ScheduleVerifiedPrincipal principal, UUID assignmentId);

    default void requireScheduleRead(ScheduleVerifiedPrincipal principal, UUID assignmentId) {
      throw denied();
    }
  }

  private final OperationsAuthorityClients clients;
  private final LocalPolicy policy;
  private final Clock clock;
  private final org.springframework.core.env.Environment deployment;
  private final AtomicBoolean closed = new AtomicBoolean();

  public static String profile(Map<String, String> env) {
    String profile = env.getOrDefault("OPERATIONS_RUNTIME_PROFILE", "DISABLED");
    String active = env.getOrDefault("SPRING_PROFILES_ACTIVE", "");
    String system = System.getProperty("spring.profiles.active", "");
    if (!java.util.Set.of("DISABLED", "REVIEWED_NON_PRODUCTION").contains(profile)
        || (profile.equals("REVIEWED_NON_PRODUCTION")
            && (java.util.Arrays.stream((active + "," + system).split(","))
                    .map(String::strip)
                    .anyMatch(v -> v.equalsIgnoreCase("prod") || v.equalsIgnoreCase("production"))
                || !(java.util.Arrays.asList(active.split(",")).contains("test")
                    || java.util.Arrays.asList(active.split(",")).contains("development"))
                || "production".equals(env.get("NODE_ENV"))
                || "production".equals(System.getenv("NODE_ENV")))))
      throw new IllegalArgumentException("Reviewed non-production Operations profile unavailable");
    return profile;
  }

  public static ReviewedOperationsComposition open(
      Map<String, String> env,
      org.springframework.core.env.Environment deployment,
      LocalPolicy policy) {
    var settings = Map.copyOf(env);
    requireDeployment(deployment);
    if (!profile(settings).equals("REVIEWED_NON_PRODUCTION") || policy == null)
      throw new IllegalArgumentException(
          "Explicit composition and independent registration policy required");
    policy.requireCurrentRegistration();
    return new ReviewedOperationsComposition(
        OperationsAuthorityClients.fromEnvironment(settings),
        policy,
        Clock.systemUTC(),
        deployment);
  }

  private ReviewedOperationsComposition(
      OperationsAuthorityClients clients,
      LocalPolicy policy,
      Clock clock,
      org.springframework.core.env.Environment deployment) {
    this.clients = clients;
    this.policy = policy;
    this.clock = clock;
    this.deployment = deployment;
  }

  private static void requireDeployment(org.springframework.core.env.Environment deployment) {
    Objects.requireNonNull(deployment);
    var profiles = java.util.Arrays.asList(deployment.getActiveProfiles());
    if (profiles.stream()
            .anyMatch(v -> v.equalsIgnoreCase("prod") || v.equalsIgnoreCase("production"))
        || !(profiles.contains("test") || profiles.contains("development"))
        || !"REVIEWED_NON_PRODUCTION".equals(deployment.getProperty("OPERATIONS_RUNTIME_PROFILE"))
        || "production".equals(deployment.getProperty("NODE_ENV"))) throw denied();
  }

  private void current() {
    requireDeployment(deployment);
    if (closed.get()
        || "production".equals(System.getenv("NODE_ENV"))
        || java.util.Arrays.stream(System.getProperty("spring.profiles.active", "").split(","))
            .anyMatch(
                v ->
                    v.strip().equalsIgnoreCase("production") || v.strip().equalsIgnoreCase("prod")))
      throw denied();
    policy.requireCurrentRegistration();
  }

  /**
   * A fresh object for one independently admitted invocation. Context is never global/thread-local.
   */
  public Invocation forInvocation(
      ScheduleVerifiedPrincipal admitted, String delegatedToken, UUID resource) {
    current();
    Objects.requireNonNull(admitted);
    var proof = new InboundScheduleReadVerifier.Context(admitted.serviceIdentity(), delegatedToken);
    UUID account;
    try {
      account = UUID.fromString(admitted.accountIdentity());
    } catch (RuntimeException invalid) {
      throw denied();
    }
    return new Invocation(admitted, account, proof, Objects.requireNonNull(resource));
  }

  public final class Invocation {
    private final ScheduleVerifiedPrincipal principal;
    private final UUID account;
    private final UUID resource;
    private final InboundScheduleReadVerifier.Context proof;

    private Invocation(
        ScheduleVerifiedPrincipal p,
        UUID account,
        InboundScheduleReadVerifier.Context proof,
        UUID resource) {
      this.principal = p;
      this.account = account;
      this.proof = proof;
      this.resource = resource;
    }

    @Override
    public String toString() {
      return "ReviewedOperationsInvocation[redacted]";
    }

    public AssignmentContextClient.Assignment lookup(UUID assignmentId) {
      if (!resource.equals(assignmentId)) throw denied();
      current();
      policy.requireAssignmentRead(principal, assignmentId);
      var session = session();
      current();
      policy.requireAssignmentRead(principal, assignmentId);
      if (!account.equals(session.accountId())
          || !session.sessionExpiresAt().isAfter(clock.instant())) throw denied();
      AssignmentContextClient.Assignment assignment;
      try {
        assignment = clients.assignments().lookup(assignmentId);
      } catch (AuthorityClientException e) {
        if (e.kind() == AuthorityClientException.Kind.SERVICE_AUTH_INVALID
            || e.kind() == AuthorityClientException.Kind.SERVICE_ACCESS_DENIED)
          throw new AuthorityClientException(AuthorityClientException.Kind.CONTRACT_UNAVAILABLE);
        throw e;
      }
      current();
      policy.requireAssignmentRead(principal, assignmentId);
      if (!account.equals(assignment.workerAccountId())
          && !account.equals(assignment.publisherAccountId())) throw denied();
      // A successful lookup does not turn into a mutation grant.
      var finalSession = session();
      current();
      policy.requireAssignmentRead(principal, assignmentId);
      if (!session.accountId().equals(finalSession.accountId())
          || !session.sessionId().equals(finalSession.sessionId())
          || !finalSession.sessionExpiresAt().isAfter(clock.instant())) throw denied();
      return assignment;
    }

    private AuthSessionClient.Session session() {
      try {
        return clients.auth().check(proof.delegatedAccessToken());
      } catch (AuthorityClientException e) {
        if (e.kind() == AuthorityClientException.Kind.SERVICE_AUTH_INVALID
            || e.kind() == AuthorityClientException.Kind.SERVICE_ACCESS_DENIED)
          throw new AuthorityClientException(AuthorityClientException.Kind.AUTH_UNAVAILABLE);
        throw e;
      }
    }

    /** Lookup-only worker resolution. Never registered as Spring's mutation authority. */
    public ScheduleWorkerAuthority workerLookup() {
      return new ScheduleWorkerAuthority() {
        @Override
        public UUID worker(String assignment) {
          return lookup(UUID.fromString(assignment)).workerAccountId();
        }
      };
    }

    public RequestBoundScheduleReadAuthorization scheduleRead(
        InboundScheduleReadVerifier inbound, ScheduleReadPolicy readPolicy) {
      current();
      Objects.requireNonNull(inbound);
      Objects.requireNonNull(readPolicy);
      // The real inbound admission remains an explicit receiver dependency.
      var pinned =
          new InboundScheduleReadVerifier() {
            @Override
            public Context verify(ScheduleListQuery query) {
              current();
              if (!resource.toString().equals(query.assignmentId())) throw denied();
              var actual = inbound.verify(query);
              if (actual == null
                  || !actual.serviceIdentity().equals(proof.serviceIdentity())
                  || !actual.delegatedAccessToken().equals(proof.delegatedAccessToken()))
                throw denied();
              policy.requireAssignmentRead(principal, UUID.fromString(query.assignmentId()));
              return proof;
            }
          };
      var boundPolicy =
          new ScheduleReadPolicy() {
            private void bound(Context context, ScheduleListQuery query) {
              current();
              if (!principal.equals(context.principal())
                  || !resource.toString().equals(query.assignmentId())) throw denied();
              policy.requireScheduleRead(principal, resource);
            }

            @Override
            public void requireQuery(Context context, ScheduleListQuery query) {
              bound(context, query);
              readPolicy.requireQuery(context, query);
              bound(context, query);
            }

            @Override
            public void requireDisclosure(
                Context context, ScheduleListQuery query, java.util.List<ScheduleSummary> rows) {
              bound(context, query);
              readPolicy.requireDisclosure(context, query, rows);
              bound(context, query);
            }
          };
      return new RequestBoundScheduleReadAuthorization(
          pinned, clients.auth(), clients.assignments(), boundPolicy, clock);
    }
  }

  private static AccessDeniedException denied() {
    return new AccessDeniedException("Operations composition access unavailable");
  }

  @Override
  public void close() {
    if (closed.compareAndSet(false, true)) clients.close();
  }
}
