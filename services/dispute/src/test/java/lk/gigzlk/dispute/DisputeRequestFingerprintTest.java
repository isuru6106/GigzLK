package lk.gigzlk.dispute;

import java.util.UUID;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DisputeRequestFingerprintTest {

    @Test
    void versionOneMatchesFixedCompatibilityVector() {
        assertEquals(
            "d99ad8d10376f03e9739e629e4377a258e17c6f5840ab5e44ebd7bc2dcc6c6fe",
            DisputeRequestFingerprint.openCase(
                "assignment-1",
                "actor-1",
                "PAYMENT",
                "Work payment question"
            )
        );
    }

    @Test
    void identicalRequestsProduceIdenticalFingerprints() {
        assertEquals(
            open("assignment", "actor", "reason", "description"),
            open("assignment", "actor", "reason", "description")
        );
    }

    @Test
    void changingAnyOpenCaseFieldChangesTheFingerprint() {
        String original = open("assignment", "actor", "reason", "description");

        assertNotEquals(original,
            open("other-assignment", "actor", "reason", "description"));
        assertNotEquals(original,
            open("assignment", "other-actor", "reason", "description"));
        assertNotEquals(original,
            open("assignment", "actor", "other-reason", "description"));
        assertNotEquals(original,
            open("assignment", "actor", "reason", "other-description"));
    }

    @Test
    void fieldBoundariesCannotBeConfusedByConcatenation() {
        assertNotEquals(
            open("ab", "c", "reason", "description"),
            open("a", "bc", "reason", "description")
        );
    }

    @Test
    void whitespaceAndCaseArePreserved() {
        String original = open("Assignment", "actor", "reason", "description");

        assertNotEquals(original,
            open("assignment", "actor", "reason", "description"));
        assertNotEquals(original,
            open(" Assignment ", "actor", "reason", "description"));
        assertNotEquals(original,
            open("Assignment", "actor", "reason", "description "));
    }

    @Test
    void validUnicodeIsStableWithoutNormalization() {
        String sinhala = "ගෙවීම පිළිබඳ ප්‍රශ්නය";

        assertEquals(
            open("assignment", "actor", "reason", sinhala),
            open("assignment", "actor", "reason", sinhala)
        );

        assertNotEquals(
            open("assignment", "actor", "reason", "\u00e9"),
            open("assignment", "actor", "reason", "e\u0301")
        );
    }

    @Test
    void outputIsLowercaseSha256Hex() {
        String fingerprint =
            open("assignment", "actor", "reason", "description");

        assertTrue(fingerprint.matches("[0-9a-f]{64}"));
    }

    @Test
    void reviewFingerprintBindsCaseVersionAndActor() {
        UUID caseId = UUID.fromString(
            "11111111-1111-4111-8111-111111111111"
        );

        String original =
            DisputeRequestFingerprint.startReview(caseId, 1L, "actor");

        assertEquals(original,
            DisputeRequestFingerprint.startReview(caseId, 1L, "actor"));

        assertNotEquals(original,
            DisputeRequestFingerprint.startReview(
                UUID.fromString("22222222-2222-4222-8222-222222222222"),
                1L, "actor"
            ));

        assertNotEquals(original,
            DisputeRequestFingerprint.startReview(caseId, 2L, "actor"));

        assertNotEquals(original,
            DisputeRequestFingerprint.startReview(caseId, 1L, "other-actor"));
    }

    @Test
    void invalidTextIsRejected() {
        assertThrows(IllegalArgumentException.class,
            () -> open(null, "actor", "reason", "description"));
        assertThrows(IllegalArgumentException.class,
            () -> open("assignment", " ", "reason", "description"));
        assertThrows(IllegalArgumentException.class,
            () -> open("assignment", "actor", "", "description"));
        assertThrows(IllegalArgumentException.class,
            () -> open("assignment", "actor", "reason", "\t\n"));

        String nul = String.valueOf((char) 0);
        assertThrows(IllegalArgumentException.class,
            () -> open("assignment", "actor", "reason", "text" + nul));
    }

    @Test
    void malformedUnicodeIsRejectedInsteadOfReplaced() {
        String unpairedSurrogate = String.valueOf((char) 0xD800);

        assertThrows(IllegalArgumentException.class,
            () -> open(
                "assignment", "actor", "reason", unpairedSurrogate
            ));
    }

    @Test
    void descriptionLimitCountsUnicodeCodePoints() {
        String emoji = new String(Character.toChars(0x1F600));

        assertTrue(
            open("assignment", "actor", "reason", emoji.repeat(4000))
                .matches("[0-9a-f]{64}")
        );

        assertThrows(IllegalArgumentException.class,
            () -> open(
                "assignment", "actor", "reason", emoji.repeat(4001)
            ));
    }

    @Test
    void unsupportedReviewVersionsAreRejected() {
        UUID caseId = UUID.randomUUID();

        assertThrows(IllegalArgumentException.class,
            () -> DisputeRequestFingerprint.startReview(caseId, 0L, "actor"));
        assertThrows(IllegalArgumentException.class,
            () -> DisputeRequestFingerprint.startReview(caseId, -1L, "actor"));
        assertThrows(IllegalArgumentException.class,
            () -> DisputeRequestFingerprint.startReview(
                caseId, Long.MAX_VALUE, "actor"
            ));
        assertThrows(NullPointerException.class,
            () -> DisputeRequestFingerprint.startReview(null, 1L, "actor"));
    }

    private static String open(
            String assignment, String actor, String reason, String description) {
        return DisputeRequestFingerprint.openCase(
            assignment, actor, reason, description
        );
    }
}