package lk.gigzlk.dispute;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Objects;
import java.util.UUID;

/**
 * Version 1 fingerprints for internal Dispute mutation requests.
 *
 * Fields are encoded separately with byte-length prefixes.
 * Text is preserved without trimming or Unicode normalization.
 * Correlation IDs are tracing metadata and are not request bindings.
 */
public final class DisputeRequestFingerprint {

    private DisputeRequestFingerprint() {
    }

    public static String openCase(
            String assignmentId,
            String actorAccountId,
            String reasonCode,
            String description) {

        requireText(assignmentId, "assignmentId");
        requireText(actorAccountId, "actorAccountId");
        requireText(reasonCode, "reasonCode");
        requireText(description, "description");

        if (description.codePointCount(0, description.length()) > 4000) {
            throw new IllegalArgumentException(
                "description exceeds the supported length"
            );
        }

        return fingerprint(
            "gigzlk-dispute-request",
            "1",
            "OPEN_CASE",
            assignmentId,
            actorAccountId,
            reasonCode,
            description
        );
    }

    public static String startReview(
            UUID caseId,
            long expectedVersion,
            String actorAccountId) {

        Objects.requireNonNull(caseId, "caseId");
        requireText(actorAccountId, "actorAccountId");

        if (expectedVersion < 1 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException(
                "expectedVersion is outside the supported range"
            );
        }

        return fingerprint(
            "gigzlk-dispute-request",
            "1",
            "START_REVIEW",
            caseId.toString(),
            Long.toString(expectedVersion),
            actorAccountId
        );
    }

    public static String requestResponse(
            UUID caseId,
            long expectedVersion,
            String actorAccountId,
            String requestedAccountId) {

        Objects.requireNonNull(caseId, "caseId");
        requireText(actorAccountId, "actorAccountId");
        if (expectedVersion < 1 || expectedVersion == Long.MAX_VALUE) {
            throw new IllegalArgumentException(
                "expectedVersion is outside the supported range"
            );
        }
        requireText(requestedAccountId, "requestedAccountId");
        return fingerprint(
            "gigzlk-dispute-request", "1", "REQUEST_RESPONSE",
            caseId.toString(), Long.toString(expectedVersion),
            actorAccountId, requestedAccountId
        );
    }

    public static String lifecycle(DisputeLifecycleMutation command, String actorAccountId) {
        Objects.requireNonNull(command, "command");
        requireText(actorAccountId, "actorAccountId");
        return fingerprint(
            "gigzlk-dispute-request", "1", command.operation().name(),
            command.caseId().toString(), Long.toString(command.expectedVersion()),
            actorAccountId,
            command.responseRequestId() == null ? "" : command.responseRequestId().toString(),
            command.text(), command.outcomeCode() == null ? "" : command.outcomeCode()
        );
    }

    private static String fingerprint(String... fields) {
        MessageDigest digest;

        try {
            digest = MessageDigest.getInstance("SHA-256");
        }
        catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 unavailable", exception);
        }

        for (String field : fields) {
            byte[] bytes = strictUtf8(field);

            digest.update(
                ByteBuffer.allocate(Integer.BYTES)
                    .putInt(bytes.length)
                    .array()
            );
            digest.update(bytes);
        }

        return HexFormat.of().formatHex(digest.digest());
    }

    private static byte[] strictUtf8(String value) {
        try {
            ByteBuffer encoded = StandardCharsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .encode(CharBuffer.wrap(value));

            byte[] bytes = new byte[encoded.remaining()];
            encoded.get(bytes);
            return bytes;
        }
        catch (CharacterCodingException exception) {
            throw new IllegalArgumentException(
                "Request text contains invalid Unicode"
            );
        }
    }

    private static void requireText(String value, String field) {
        if (value == null || value.isBlank() || value.indexOf('\0') >= 0) {
            throw new IllegalArgumentException(
                field + " must contain valid nonblank text"
            );
        }
    }
}
