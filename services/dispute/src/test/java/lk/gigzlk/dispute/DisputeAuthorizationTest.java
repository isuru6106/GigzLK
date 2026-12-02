package lk.gigzlk.dispute;

import java.util.UUID;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

class DisputeAuthorizationTest {

    private final DisputeAuthorization unavailable =
        new UnavailableDisputeAuthorization();

    @Test
    void defaultAdapterRejectsOpeningAuthorization() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailable.authorizeAttempt(
                proof(),
                DisputeAuthorization.Operation.OPEN_CASE,
                "assignment-1"
            )
        );
    }

    @Test
    void defaultAdapterRejectsReviewAuthorization() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailable.authorizeAttempt(
                proof(),
                DisputeAuthorization.Operation.START_REVIEW,
                UUID.randomUUID().toString()
            )
        );
    }

    @Test
    void defaultAdapterRejectsResultDisclosure() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailable.authorizeResult(
                proof(),
                DisputeAuthorization.Operation.OPEN_CASE,
                "assignment-1",
                new DisputeAuthorization.AuthorizedCaller(
                    "test-only-scope",
                    "test-only-account"
                ),
                UUID.randomUUID()
            )
        );
    }

    @Test
    void absentContextNeverGrantsPermission() {
        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailable.authorizeAttempt(null, null, null)
        );

        assertThrows(
            DisputeAuthorization.UnavailableException.class,
            () -> unavailable.authorizeResult(
                null, null, null, null, null
            )
        );
    }

    @Test
    void identityBindingPreservesOpaqueValues() {
        var caller = new DisputeAuthorization.AuthorizedCaller(
            " scope:Account-A ",
            " Account-A "
        );

        assertEquals(" scope:Account-A ", caller.callerScope());
        assertEquals(" Account-A ", caller.accountId());
    }

    @Test
    void identityBindingRejectsInvalidIdentifiers() {
        String[] invalid = {
            null,
            "",
            "   ",
            "account\0value",
            "\uD800",
            "\uDC00"
        };

        for (String value : invalid) {
            assertThrows(
                IllegalArgumentException.class,
                () -> new DisputeAuthorization.AuthorizedCaller(
                    value, "account-1"
                )
            );

            assertThrows(
                IllegalArgumentException.class,
                () -> new DisputeAuthorization.AuthorizedCaller(
                    "scope-1", value
                )
            );
        }
    }

    @Test
    void diagnosticStringsDoNotExposeIdentityOrProofReference() {
        UUID reference = UUID.randomUUID();
        var proof = new DisputeAuthorization.ProofReference(reference);
        var caller = new DisputeAuthorization.AuthorizedCaller(
            "private-scope",
            "private-account"
        );

        assertFalse(proof.toString().contains(reference.toString()));
        assertFalse(caller.toString().contains("private-scope"));
        assertFalse(caller.toString().contains("private-account"));
    }

    @Test
    void proofReferenceRequiresAValue() {
        assertThrows(
            NullPointerException.class,
            () -> new DisputeAuthorization.ProofReference(null)
        );
    }

    private static DisputeAuthorization.ProofReference proof() {
        return new DisputeAuthorization.ProofReference(UUID.randomUUID());
    }
}