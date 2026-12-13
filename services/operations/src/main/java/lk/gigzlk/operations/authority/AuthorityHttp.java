package lk.gigzlk.operations.authority;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;

/** No redirects or automatic application retries. Deadline includes body consumption. */
final class AuthorityHttp implements AutoCloseable {
    private final Duration timeout;
    private final HttpClient client;

    AuthorityHttp(Duration timeout) {
        this(timeout, null);
    }

    // Package-private transport seam; normal runtime always builds the native client.
    AuthorityHttp(Duration timeout, HttpClient transport) {
        if (timeout == null || timeout.compareTo(Duration.ofMillis(10)) < 0 || timeout.compareTo(Duration.ofSeconds(3)) > 0)
            throw new IllegalArgumentException("Authority timeout must be 10ms through 3s");
        this.timeout = timeout;
        client = transport != null ? transport : HttpClient.newBuilder().connectTimeout(timeout).followRedirects(HttpClient.Redirect.NEVER)
                .version(HttpClient.Version.HTTP_1_1).build();
    }

    static URI endpoint(URI uri, String path) {
        if (uri == null || uri.getHost() == null || uri.getPort() == 0 || uri.getPort() > 65535
                || uri.getRawUserInfo() != null || uri.getRawQuery() != null
                || uri.getRawFragment() != null || !path.equals(uri.getRawPath())
                || !("https".equals(uri.getScheme()) || ("http".equals(uri.getScheme())
                    && Set.of("localhost", "127.0.0.1", "[::1]").contains(uri.getHost()))))
            throw new IllegalArgumentException("Invalid authority endpoint");
        return uri;
    }

    HttpResponse<byte[]> send(URI uri, String assertion, byte[] body) throws Exception {
        var request = HttpRequest.newBuilder(uri).timeout(timeout)
                .header("Authorization", "Bearer " + assertion).header("Accept", "application/json")
                .header("Accept-Encoding", "identity").header("Cache-Control", "no-store");
        if (body == null) request.GET();
        else request.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofByteArray(body));
        var future = client.sendAsync(request.build(), info -> new BoundedBody());
        try {
            var response = future.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            var type = response.headers().firstValue("Content-Type").orElse("");
            if (!type.matches("(?i)application/json(?:\\s*;.*)?")
                    || !response.headers().firstValue("Content-Encoding").orElse("identity").equalsIgnoreCase("identity")
                    || response.headers().allValues("Cache-Control").stream().flatMap(v -> java.util.Arrays.stream(v.split(",")))
                        .noneMatch(v -> v.strip().equalsIgnoreCase("no-store")))
                throw new IllegalStateException("Invalid authority response");
            return response;
        } catch (InterruptedException interrupted) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw interrupted;
        } catch (Exception failure) {
            future.cancel(true);
            throw failure;
        }
    }

    @Override public void close() { client.shutdownNow(); }

    private static final class BoundedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final CompletableFuture<byte[]> body = new CompletableFuture<>();
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private Flow.Subscription subscription;
        public CompletionStage<byte[]> getBody() { return body; }
        public void onSubscribe(Flow.Subscription value) { subscription = value; value.request(1); }
        public void onNext(List<ByteBuffer> buffers) {
            for (var buffer : buffers) {
                if (buffer.remaining() > 8192 - bytes.size()) {
                    subscription.cancel(); body.completeExceptionally(new IllegalStateException("Authority body too large")); return;
                }
                var chunk = new byte[buffer.remaining()]; buffer.get(chunk); bytes.writeBytes(chunk);
            }
            subscription.request(1);
        }
        public void onError(Throwable error) { body.completeExceptionally(error); }
        public void onComplete() { body.complete(bytes.toByteArray()); }
    }
}
