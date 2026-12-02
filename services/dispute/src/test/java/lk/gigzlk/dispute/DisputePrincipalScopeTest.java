package lk.gigzlk.dispute;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class DisputePrincipalScopeTest {

    @Test
    void matchesFixedVersionOneEncoding() {
        assertEquals(
            "ds1:050b72143b306d3e73195f5598e54549"
                + "e5821c2f15e2c65519d72f33b86acc14",
            DisputePrincipalScope.encode(
                "synthetic-service",
                "synthetic-account"
            )
        );
    }

    @Test
    void sameIdentitiesProduceSameScope() {
        String first = DisputePrincipalScope.encode(
            "synthetic-service",
            "synthetic-account"
        );

        String second = DisputePrincipalScope.encode(
            new String("synthetic-service"),
            new String("synthetic-account")
        );

        assertEquals(first, second);
        assertTrue(first.matches("ds1:[0-9a-f]{64}"));
    }

    @Test
    void changingEitherIdentityChangesScope() {
        String original = DisputePrincipalScope.encode(
            "service-a",
            "account-a"
        );

        assertAll(
            () -> assertNotEquals(
                original,
                DisputePrincipalScope.encode(
                    "service-b",
                    "account-a"
                )
            ),
            () -> assertNotEquals(
                original,
                DisputePrincipalScope.encode(
                    "service-a",
                    "account-b"
                )
            )
        );
    }

    @Test
    void fieldBoundariesAndFieldOrderRemainDistinct() {
        assertAll(
            () -> assertNotEquals(
                DisputePrincipalScope.encode("ab", "c"),
                DisputePrincipalScope.encode("a", "bc")
            ),
            () -> assertNotEquals(
                DisputePrincipalScope.encode("service", "account"),
                DisputePrincipalScope.encode("account", "service")
            ),
            () -> assertNotEquals(
                DisputePrincipalScope.encode("a:b", "c"),
                DisputePrincipalScope.encode("a", "b:c")
            )
        );
    }

    @Test
    void preservesCaseAndUnicodeSpelling() {
        assertAll(
            () -> assertNotEquals(
                DisputePrincipalScope.encode("Service", "account"),
                DisputePrincipalScope.encode("service", "account")
            ),
            () -> assertNotEquals(
                DisputePrincipalScope.encode("service", "\u00e9"),
                DisputePrincipalScope.encode("service", "e\u0301")
            )
        );

        assertDoesNotThrow(
            () -> DisputePrincipalScope.encode(
                "synthetic-service",
                "account-\uD83D\uDE00"
            )
        );
    }

    @Test
    void rejectsMissingBlankAndBoundaryWhitespaceIdentities() {
        String[] invalid = {
            null,
            "",
            " ",
            " service",
            "service ",
            "\u2003service",
            "service\u2003"
        };

        for (String value : invalid) {
            assertAll(
                () -> assertThrows(
                    IllegalArgumentException.class,
                    () -> DisputePrincipalScope.encode(
                        value,
                        "account"
                    )
                ),
                () -> assertThrows(
                    IllegalArgumentException.class,
                    () -> DisputePrincipalScope.encode(
                        "service",
                        value
                    )
                )
            );
        }
    }

    @Test
    void rejectsControlCharactersInEitherIdentity() {
        String[] invalid = {
            "identity\0suffix",
            "identity\nsuffix",
            "identity\tsuffix",
            "identity\u007fsuffix",
            "identity\u0085suffix"
        };

        for (String value : invalid) {
            assertAll(
                () -> assertThrows(
                    IllegalArgumentException.class,
                    () -> DisputePrincipalScope.encode(
                        value,
                        "account"
                    )
                ),
                () -> assertThrows(
                    IllegalArgumentException.class,
                    () -> DisputePrincipalScope.encode(
                        "service",
                        value
                    )
                )
            );
        }
    }

    @Test
    void rejectsMalformedUnicodeInEitherIdentity() {
        String[] invalid = {
            "identity\uD800",
            "identity\uDC00",
            "identity\uD800suffix"
        };

        for (String value : invalid) {
            assertAll(
                () -> assertThrows(
                    IllegalArgumentException.class,
                    () -> DisputePrincipalScope.encode(
                        value,
                        "account"
                    )
                ),
                () -> assertThrows(
                    IllegalArgumentException.class,
                    () -> DisputePrincipalScope.encode(
                        "service",
                        value
                    )
                )
            );
        }
    }

    @Test
    void acceptsExactByteLimitAndRejectsOversizedAscii() {
        String atLimit = "a".repeat(1024);
        String oversized = "a".repeat(1025);

        assertAll(
            () -> assertDoesNotThrow(
                () -> DisputePrincipalScope.encode(
                    atLimit,
                    atLimit
                )
            ),
            () -> assertThrows(
                IllegalArgumentException.class,
                () -> DisputePrincipalScope.encode(
                    oversized,
                    "account"
                )
            ),
            () -> assertThrows(
                IllegalArgumentException.class,
                () -> DisputePrincipalScope.encode(
                    "service",
                    oversized
                )
            )
        );
    }

    @Test
    void enforcesUtf8ByteLimitRatherThanOnlyCharacterCount() {
        String atLimit = "\u00e9".repeat(512);
        String oversized = "\u00e9".repeat(513);

        assertAll(
            () -> assertDoesNotThrow(
                () -> DisputePrincipalScope.encode(
                    atLimit,
                    atLimit
                )
            ),
            () -> assertThrows(
                IllegalArgumentException.class,
                () -> DisputePrincipalScope.encode(
                    oversized,
                    "account"
                )
            ),
            () -> assertThrows(
                IllegalArgumentException.class,
                () -> DisputePrincipalScope.encode(
                    "service",
                    oversized
                )
            )
        );
    }
}