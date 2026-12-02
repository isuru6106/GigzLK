package lk.gigzlk.operations.scheduling;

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

public final class SchedulePrincipalScope {

    private static final int MAX_IDENTITY_BYTES = 1024;

    private SchedulePrincipalScope() {
    }

    /**
     * Encodes identities supplied by a trusted verifier.
     * Calling this method does not authenticate either identity.
     *
     * Identity spelling is preserved: no trimming, lowercasing
     * or Unicode normalization is performed.
     *
     * Token, assertion and session IDs are deliberately excluded.
     */
    public static String encode(
            String serviceIdentity,
            String accountIdentity
    ) {
        byte[] service = identityBytes(serviceIdentity);
        byte[] account = identityBytes(accountIdentity);

        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();

            try (DataOutputStream output = new DataOutputStream(bytes)) {
                writeField(
                        output,
                        "gigzlk.operations.schedule.principal.v1"
                                .getBytes(StandardCharsets.UTF_8)
                );
                writeField(output, service);
                writeField(output, account);
            }

            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(bytes.toByteArray());

            return "sc1:" + HexFormat.of().formatHex(digest);
        } catch (IOException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException(
                    "Unable to encode scheduling principal scope",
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
            throw new IllegalArgumentException("Invalid principal identity");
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
        } catch (CharacterCodingException exception) {
            throw new IllegalArgumentException(
                    "Invalid principal identity encoding",
                    exception
            );
        }
    }

    private static void writeField(
            DataOutputStream output,
            byte[] value
    ) throws IOException {
        output.writeInt(value.length);
        output.write(value);
    }
}