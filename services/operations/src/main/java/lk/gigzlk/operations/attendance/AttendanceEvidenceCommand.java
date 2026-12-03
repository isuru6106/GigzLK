package lk.gigzlk.operations.attendance;

import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

/** Proof reference and digest supplied for verification by the evidence adapter. */
public record AttendanceEvidenceCommand(
        UUID scheduleId, AttendanceAction action, long scheduleVersion,
        String issuer, UUID proofId, String payloadDigest
) {
    private static final Pattern ISSUER = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,99}");
    private static final Pattern DIGEST = Pattern.compile("[0-9a-f]{64}");

    public AttendanceEvidenceCommand {
        Objects.requireNonNull(scheduleId, "scheduleId is required");
        Objects.requireNonNull(action, "action is required");
        Objects.requireNonNull(proofId, "proofId is required");
        if (scheduleVersion < 0) {
            throw new IllegalArgumentException("Schedule version cannot be negative");
        }
        if (issuer == null || !ISSUER.matcher(issuer).matches()) {
            throw new IllegalArgumentException("Invalid evidence issuer");
        }
        if (payloadDigest == null || !DIGEST.matcher(payloadDigest).matches()) {
            throw new IllegalArgumentException("Invalid evidence payload digest");
        }
    }
}