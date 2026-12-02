package lk.gigzlk.operations.scheduling;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Objects;

public final class ScheduleCreationFingerprint {

    private ScheduleCreationFingerprint() {
    }

    public static String calculate(CreateScheduleCommand command) {
        Objects.requireNonNull(command, "command is required");

        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();

            try (DataOutputStream output = new DataOutputStream(bytes)) {
                writeField(output, "gigzlk.schedule.create.v1");
                writeField(output, command.callerId());
                writeField(output, command.requestId().toString());
                writeField(output, command.assignmentId());
                writeField(output, command.startsAt().toString());
                writeField(output, command.endsAt().toString());
                writeField(output, command.timeZone());
            }

            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(bytes.toByteArray());

            return HexFormat.of().formatHex(digest);
        } catch (IOException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException(
                    "Unable to calculate schedule request fingerprint",
                    exception
            );
        }
    }

    private static void writeField(
            DataOutputStream output,
            String value
    ) throws IOException {
        byte[] encoded = value.getBytes(StandardCharsets.UTF_8);
        output.writeInt(encoded.length);
        output.write(encoded);
    }
}