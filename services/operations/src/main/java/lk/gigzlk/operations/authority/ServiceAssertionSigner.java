package lk.gigzlk.operations.authority;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.RSAPrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Clock;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;

/** Receiver-specific signer; tokens and keys must never be logged or persisted as retry identity. */
public final class ServiceAssertionSigner {
    private final String issuer, subject, audience, keyId;
    private final RSAPrivateKey key;
    private final Clock clock;

    public ServiceAssertionSigner(String issuer, String subject, String audience, String keyId,
                                  PrivateKey key, Clock clock) {
        this.issuer = reference(issuer);
        this.subject = reference(subject);
        this.audience = reference(audience);
        if (keyId == null || !keyId.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,63}"))
            throw new IllegalArgumentException("Invalid assertion key identifier");
        if (!(key instanceof RSAPrivateKey rsa) || !"RSA".equals(key.getAlgorithm()) || rsa.getModulus().bitLength() < 2048)
            throw new IllegalArgumentException("An RSA private key of at least 2048 bits is required");
        this.keyId = keyId;
        this.key = rsa;
        this.clock = java.util.Objects.requireNonNull(clock);
    }

    public String audience() { return audience; }

    public String issue() {
        try {
            long now = clock.instant().getEpochSecond();
            if (now < 0) throw new IllegalStateException();
            var header = Map.of("alg", "RS256", "typ", "gigzlk-service-assertion+jwt", "kid", keyId);
            var claims = Map.of("iss", issuer, "sub", subject, "aud", audience,
                    "iat", now, "exp", Math.addExact(now, 30), "jti", UUID.randomUUID().toString().replace("-", ""));
            var encoder = Base64.getUrlEncoder().withoutPadding();
            byte[] headerBytes = AuthorityJson.MAPPER.writeValueAsBytes(header);
            byte[] claimBytes = AuthorityJson.MAPPER.writeValueAsBytes(claims);
            if (headerBytes.length > 512 || claimBytes.length > 2048) throw new IllegalStateException();
            String input = encoder.encodeToString(headerBytes) + "." + encoder.encodeToString(claimBytes);
            var signature = Signature.getInstance("SHA256withRSA");
            signature.initSign(key);
            signature.update(input.getBytes(StandardCharsets.US_ASCII));
            String token = input + "." + encoder.encodeToString(signature.sign());
            if (token.length() > 4096) throw new IllegalStateException();
            return token;
        } catch (Exception ignored) {
            throw new IllegalStateException("Service assertion unavailable");
        }
    }

    public static PrivateKey readPkcs8Pem(String pem) {
        try {
            if (pem == null || pem.length() > 16_384) throw new IllegalArgumentException();
            var value = pem.strip();
            if (!value.startsWith("-----BEGIN PRIVATE KEY-----") || !value.endsWith("-----END PRIVATE KEY-----"))
                throw new IllegalArgumentException();
            var encoded = value.substring(27, value.length() - 25).replaceAll("\\s", "");
            return KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(encoded)));
        } catch (Exception ignored) {
            throw new IllegalArgumentException("Invalid PKCS8 RSA private key");
        }
    }

    private static String reference(String value) {
        if (value == null || value.isBlank() || value.length() > 255 || !value.equals(value.strip())
                || value.chars().anyMatch(c -> c < 33 || c > 126))
            throw new IllegalArgumentException("Invalid service identity configuration");
        return value;
    }
}
