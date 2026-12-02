package lk.gigzlk.operations.scheduling;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SchedulePrincipalScopeTests {

    @Test
    void producesVersionedScopeWithinCallerLimit() {
        String scope = SchedulePrincipalScope.encode(
                "synthetic-service",
                "synthetic-account"
        );

        assertEquals(68, scope.length());
        assertTrue(scope.matches("sc1:[0-9a-f]{64}"));
    }

    @Test
    void sameIdentitiesProduceSameScopeAcrossAttempts() {
        assertEquals(
                SchedulePrincipalScope.encode("service-a", "account-a"),
                SchedulePrincipalScope.encode("service-a", "account-a")
        );
    }

    @Test
    void differentServicesHaveDifferentScopes() {
        assertNotEquals(
                SchedulePrincipalScope.encode("service-a", "account"),
                SchedulePrincipalScope.encode("service-b", "account")
        );
    }

    @Test
    void differentAccountsHaveDifferentScopes() {
        assertNotEquals(
                SchedulePrincipalScope.encode("service", "account-a"),
                SchedulePrincipalScope.encode("service", "account-b")
        );
    }

    @Test
    void fieldBoundariesAreUnambiguous() {
        assertNotEquals(
                SchedulePrincipalScope.encode("ab", "c"),
                SchedulePrincipalScope.encode("a", "bc")
        );

        assertNotEquals(
                SchedulePrincipalScope.encode("a:b", "c"),
                SchedulePrincipalScope.encode("a", "b:c")
        );
    }

    @Test
    void serviceAndAccountPositionsAreDistinct() {
        assertNotEquals(
                SchedulePrincipalScope.encode("service", "account"),
                SchedulePrincipalScope.encode("account", "service")
        );
    }

    @Test
    void preservesExactIdentitySpelling() {
        assertNotEquals(
                SchedulePrincipalScope.encode("Service", "account"),
                SchedulePrincipalScope.encode("service", "account")
        );

        assertNotEquals(
                SchedulePrincipalScope.encode("service", "\u00e9"),
                SchedulePrincipalScope.encode("service", "e\u0301")
        );
    }

    @Test
    void rejectsInvalidIdentitiesInEitherPosition() {
        String[] invalid = {
                null,
                "",
                " ",
                " leading",
                "trailing ",
                "line\nbreak",
                "tab\tvalue",
                "\u0000",
                "\uD800",
                "\uDC00",
                "a".repeat(1025),
                "\u00e9".repeat(513)
        };

        for (String value : invalid) {
            assertThrows(
                    IllegalArgumentException.class,
                    () -> SchedulePrincipalScope.encode(value, "account")
            );

            assertThrows(
                    IllegalArgumentException.class,
                    () -> SchedulePrincipalScope.encode("service", value)
            );
        }
    }

    @Test
    void acceptsIdentityAtUtf8ByteLimit() {
        assertDoesNotThrow(
                () -> SchedulePrincipalScope.encode(
                        "a".repeat(1024),
                        "\u00e9".repeat(512)
                )
        );
    }
}