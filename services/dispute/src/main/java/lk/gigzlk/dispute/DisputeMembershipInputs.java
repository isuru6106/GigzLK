package lk.gigzlk.dispute;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.interfaces.RSAKey;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.Flow;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

/** Explicit server-only preflight. Never a Spring authority bean or a case/action grant.
 * Network I/O belongs outside Dispute's locked mutation callbacks.
 */
public final class DisputeMembershipInputs implements AutoCloseable {
    public record Context(UUID accountId, UUID sessionId, Instant validUntil,
            UUID assignmentId, int contractRevision, UUID workerAccountId, UUID publisherAccountId) {}
    public record ReadBinding(Context context, String issuer, String subject, String audience,
            String action, String resource) {}
    public interface Policy {
        void assertCurrent();
        void requireRead(ReadBinding exactBinding);
    }
    public record Facts(UUID assignmentId, int contractRevision, Set<UUID> participantAccountIds,
            UUID checkedAccountId) {
        public Facts { participantAccountIds = Set.copyOf(participantAccountIds); }
    }
    public record Settings(String profile, Set<String> activeProfiles, URI authOrigin, URI contractOrigin,
            boolean allowLoopbackHttp, String issuer, String subject, String keyId, PrivateKey key,
            String authAudience, String contractAudience, int overallMs) {
        public Settings { activeProfiles = Set.copyOf(activeProfiles); }
        @Override public String toString() { return "DisputeMembershipSettings[redacted]"; }
    }
    @FunctionalInterface interface Signer { CompletionStage<String> issue(String audience); }
    public static final class Unavailable extends RuntimeException {
        public Unavailable() { super("Membership inputs unavailable"); }
    }
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private final Settings s;
    private final Policy policy;
    private final Signer signer;
    private final HttpClient client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(Duration.ofMillis(3000)).build();

    public DisputeMembershipInputs(Settings settings, Policy policy) { this(settings, policy, null); }
    // Package-private deferred signer is only for deterministic tests; runtime uses the bound RSA key.
    DisputeMembershipInputs(Settings settings, Policy policy, Signer testSigner) {
        this.s = Objects.requireNonNull(settings); this.policy = Objects.requireNonNull(policy);
        if (!"REVIEWED_NON_PRODUCTION".equals(DisputeRuntimeBoundary.profile(s.profile(), s.activeProfiles(), "")))
            throw new IllegalArgumentException("Explicit reviewed composition required");
        origin(s.authOrigin()); origin(s.contractOrigin());
        for (String v : List.of(s.issuer(), s.subject(), s.authAudience(), s.contractAudience()))
            if (v.isBlank() || !v.equals(v.strip()) || v.length() > 255 || v.chars().anyMatch(Character::isISOControl))
                throw new IllegalArgumentException("Exact service binding required");
        if (s.authAudience().equals(s.contractAudience()) || !s.keyId().matches("[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
                || !(s.key() instanceof RSAKey rsa) || rsa.getModulus().bitLength() < 2048
                || s.overallMs() < 1 || s.overallMs() > 5000)
            throw new IllegalArgumentException("Bounded signing configuration required");
        signer = testSigner == null ? this::sign : testSigner;
    }
    private void origin(URI u) {
        if (u.getHost() == null || u.getRawUserInfo() != null || u.getRawQuery() != null || u.getRawFragment() != null
                || !(u.getRawPath().isEmpty() || u.getRawPath().equals("/"))
                || !("https".equals(u.getScheme()) || (s.allowLoopbackHttp() && "http".equals(u.getScheme())
                     && Set.of("127.0.0.1", "localhost", "[::1]").contains(u.getHost()))))
            throw new IllegalArgumentException("Trusted HTTPS origin required");
    }
    private void check(Context c, boolean auth) {
        if (!"REVIEWED_NON_PRODUCTION".equals(DisputeRuntimeBoundary.profile(s.profile(), s.activeProfiles(), ""))
                || !Instant.now().isBefore(c.validUntil())) throw new Unavailable();
        policy.assertCurrent();
        policy.requireRead(new ReadBinding(c, s.issuer(), s.subject(), auth ? s.authAudience() : s.contractAudience(),
                auth ? "POST /internal/v1/auth/session/check" : "READ_ASSIGNMENT_MEMBERSHIP", (auth ? c.sessionId() : c.assignmentId()).toString()));
        if (!Instant.now().isBefore(c.validUntil())) throw new Unavailable();
    }
    private CompletionStage<String> sign(String audience) {
        try {
            var encoder = Base64.getUrlEncoder().withoutPadding();
            long now = Instant.now().getEpochSecond();
            String header = encoder.encodeToString(JSON.writeValueAsBytes(Map.of("alg", "RS256", "typ", "gigzlk-service-assertion+jwt", "kid", s.keyId())));
            String claims = encoder.encodeToString(JSON.writeValueAsBytes(Map.of("iss", s.issuer(), "sub", s.subject(), "aud", audience,
                    "jti", UUID.randomUUID().toString().replace("-", ""), "iat", now, "exp", now + 30)));
            String data = header + "." + claims;
            Signature signature = Signature.getInstance("SHA256withRSA"); signature.initSign(s.key());
            signature.update(data.getBytes(StandardCharsets.US_ASCII));
            return CompletableFuture.completedFuture(data + "." + encoder.encodeToString(signature.sign()));
        } catch (Exception e) { throw new Unavailable(); }
    }
    private static long remaining(long until) {
        long ms = TimeUnit.NANOSECONDS.toMillis(until - System.nanoTime());
        if (ms < 1) throw new Unavailable(); return ms;
    }
    private JsonNode request(Context c, String token, boolean auth, long until) {
        until = Math.min(until, System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(auth ? 3000 : 5000));
        CappedBody body = new CappedBody(); CompletableFuture<HttpResponse<byte[]>> pending = null;
        try {
            check(c, auth);
            String assertion = signer.issue(auth ? s.authAudience() : s.contractAudience()).toCompletableFuture()
                    .get(remaining(until), TimeUnit.MILLISECONDS);
            if (assertion.length() > 4096 || !assertion.matches("[-A-Za-z0-9_]+\\.[-A-Za-z0-9_]+\\.[-A-Za-z0-9_]+")) throw new Unavailable();
            String path = auth ? "/internal/v1/auth/session/check" : "/internal/contracts/assignments/" + c.assignmentId() + "/membership";
            var builder = HttpRequest.newBuilder((auth ? s.authOrigin() : s.contractOrigin()).resolve(path))
                    .timeout(Duration.ofMillis(Math.min(remaining(until), auth ? 3000 : 5000)))
                    .header("Authorization", "Bearer " + assertion).header("Accept-Encoding", "identity").header("Cache-Control", "no-store");
            if (auth) builder.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(Map.of("accessToken", token))));
            else builder.header("X-Contract-Revision", Integer.toString(c.contractRevision())).GET();
            HttpRequest req = builder.build();
            check(c, auth); // after deferred signing, with no asynchronous gap before dispatch
            remaining(until);
            pending = client.sendAsync(req, ignored -> body);
            var response = pending.get(remaining(until), TimeUnit.MILLISECONDS);
            check(c, auth); remaining(until);
            if (response.statusCode() != 200
                    || !response.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT).matches("application/json(?:\\s*;.*)?")
                    || !response.headers().firstValue("Content-Encoding").orElse("identity").equals("identity")
                    || Arrays.stream(response.headers().firstValue("Cache-Control").orElse("").split(",")).noneMatch(v -> v.strip().equalsIgnoreCase("no-store")))
                throw new Unavailable();
            // Strict UTF-8, duplicate keys and trailing tokens, with a bounded subscriber.
            String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(response.body())).toString();
            JsonNode result = JSON.readTree(text); if (!result.isObject()) throw new Unavailable(); return result;
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new Unavailable(); }
        catch (Exception e) { throw new Unavailable(); }
        finally { if (pending != null && !pending.isDone()) pending.cancel(true); body.cancel(); }
    }
    @Override public void close() { client.close(); }
    private static void fields(JsonNode n, Set<String> expected) {
        Set<String> keys = new HashSet<>(); n.properties().forEach(e -> keys.add(e.getKey()));
        if (!n.isObject() || !keys.equals(expected)) throw new Unavailable();
    }
    private void session(Context c, String token, long until) {
        JsonNode n = request(c, token, true, until);
        fields(n, Set.of("status", "accountId", "sessionId", "sessionExpiresAt", "audience", "authenticationMethods"));
        try {
            if (!n.path("status").asString().equals("ACTIVE") || !n.path("accountId").asString().equals(c.accountId().toString())
                    || !n.path("sessionId").asString().equals(c.sessionId().toString()) || !n.path("audience").asString().equals("marketplace")
                    || !n.path("authenticationMethods").toString().equals("[\"PASSWORD\"]")
                    || Instant.parse(n.path("sessionExpiresAt").asString()).isBefore(c.validUntil())) throw new Unavailable();
        } catch (RuntimeException e) { throw new Unavailable(); }
    }
    public Facts read(Context c, String accessToken) {
        try {
            Objects.requireNonNull(c.accountId()); Objects.requireNonNull(c.sessionId()); Objects.requireNonNull(c.assignmentId());
            if (c.contractRevision() < 1 || c.workerAccountId().equals(c.publisherAccountId())
                    || !Set.of(c.workerAccountId(), c.publisherAccountId()).contains(c.accountId())
                    || accessToken == null || !accessToken.matches("[\\x21-\\x7e]{1,16384}")) throw new Unavailable();
            long until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(s.overallMs());
            session(c, accessToken, until);
            JsonNode n = request(c, accessToken, false, until);
            fields(n, Set.of("assignmentId", "contractRevision", "fields"));
            if (!n.path("assignmentId").asString().equals(c.assignmentId().toString()) || !n.path("contractRevision").isInt()
                    || n.path("contractRevision").intValue() != c.contractRevision()) throw new Unavailable();
            JsonNode f = n.path("fields"); fields(f, Set.of("participantAccountIds"));
            JsonNode ids = f.path("participantAccountIds"); if (!ids.isArray() || ids.size() > 2) throw new Unavailable();
            Set<UUID> members = new HashSet<>(), parties = Set.of(c.workerAccountId(), c.publisherAccountId());
            for (JsonNode id : ids) {
                UUID parsed = UUID.fromString(id.asString());
                if (!parsed.toString().equals(id.asString()) || !parties.contains(parsed) || !members.add(parsed)) throw new Unavailable();
            }
            if (!members.contains(c.accountId())) throw new Unavailable();
            session(c, accessToken, until); check(c, false); remaining(until);
            return new Facts(c.assignmentId(), c.contractRevision(), members, c.accountId());
        } catch (RuntimeException e) { throw new Unavailable(); }
    }
    private static final class CappedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final CompletableFuture<byte[]> result = new CompletableFuture<>();
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private volatile Flow.Subscription subscription;
        public CompletionStage<byte[]> getBody() { return result; }
        public void onSubscribe(Flow.Subscription value) { subscription = value; value.request(1); }
        public void onNext(List<ByteBuffer> chunks) {
            for (ByteBuffer chunk : chunks) {
                if (bytes.size() + chunk.remaining() > 8192) { cancel(); result.completeExceptionally(new Unavailable()); return; }
                byte[] part = new byte[chunk.remaining()]; chunk.get(part); bytes.writeBytes(part);
            }
            subscription.request(1);
        }
        public void onError(Throwable error) { result.completeExceptionally(new Unavailable()); }
        public void onComplete() { result.complete(bytes.toByteArray()); }
        void cancel() { if (subscription != null) subscription.cancel(); }
    }
}
