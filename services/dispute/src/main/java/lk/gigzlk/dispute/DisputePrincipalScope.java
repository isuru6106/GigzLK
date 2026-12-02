package lk.gigzlk.dispute;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Internal candidate encoding for a stable Dispute caller namespace.
 *
 * Inputs must come from a trusted verifier. Calling this helper does not
 * authenticate a service or account, validate a session, or grant access.
 *
 * Live identity namespaces and adapter integration require review.
 */
public final class DisputePrincipalScope {

    private static final int MAX_IDENTITY_BYTES = 1024;

    private static final String DOMAIN =
        "gigzlk.dispute.principal.v1";

    private DisputePrincipalScope() {
    }

    /**
     * Encodes stable, authoritative service and account identities.
     *
     * Identities must unambiguously identify principals within the reviewed
     * trust domain. Unqualified subjects from different issuers must not
     * be treated as the same identity.
     *
     * Spelling is preserved without trimming, case conversion or Unicode
     * normalization. Boundary whitespace and control characters are rejected.
     *
     * Tokens, assertion IDs, session IDs, roles and operation keys are
     * deliberately excluded.
     */
    public static String encode(
            String serviceIdentity,
            String accountIdentity) {

        byte[] service = identityBytes(serviceIdentity);
        byte[] account = identityBytes(accountIdentity);

        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();

            try (DataOutputStream output = new DataOutputStream(bytes)) {
                writeField(
                    output,
                    DOMAIN.getBytes(StandardCharsets.UTF_8)
                );

                writeField(output, service);
                writeField(output, account);
            }

            byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(bytes.toByteArray());

            return "ds1:" + HexFormat.of().formatHex(digest);
        }
        catch (IOException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException(
                "Unable to encode Dispute principal scope",
                exception
            );
        }
    }

    private static byte[] identityBytes(String value) {
        if (value == null
                || value.isBlank()
                || value.length() > MAX_IDENTITY_BYTES
                || !value.equals(value.strip())
                || value.codePoints().anyMatch(Character::isISOControl)) {

            throw new IllegalArgumentException(
                "Invalid principal identity"
            );
        }

        try {
            ByteBuffer encoded = StandardCharsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .encode(CharBuffer.wrap(value));

            if (encoded.remaining() > MAX_IDENTITY_BYTES) {
                throw new IllegalArgumentException(
                    "Principal identity exceeds byte limit"
                );
            }

            byte[] result = new byte[encoded.remaining()];
            encoded.get(result);

            return result;
        }
        catch (CharacterCodingException exception) {
            throw new IllegalArgumentException(
                "Invalid principal identity encoding",
                exception
            );
        }
    }

    private static void writeField(
            DataOutputStream output,
            byte[] value) throws IOException {

        output.writeInt(value.length);
        output.write(value);
    }
}