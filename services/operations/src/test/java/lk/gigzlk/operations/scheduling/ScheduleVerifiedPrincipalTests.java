package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;

import static org.junit.jupiter.api.Assertions.*;

class ScheduleVerifiedPrincipalTests {

    @Test
    void derivesScopeFromBothIdentityComponents() {
        var principal = new ScheduleVerifiedPrincipal(
                "synthetic-service",
                "synthetic-account"
        );

        assertEquals(
                SchedulePrincipalScope.encode(
                        "synthetic-service",
                        "synthetic-account"
                ),
                principal.callerScope()
        );
    }

    @Test
    void sameIdentitiesPreserveScope() {
        var first = new ScheduleVerifiedPrincipal("service", "account");
        var renewed = new ScheduleVerifiedPrincipal("service", "account");

        assertEquals(first.callerScope(), renewed.callerScope());
    }

    @Test
    void differentIdentityComponentsRemainIsolated() {
        var original = new ScheduleVerifiedPrincipal("service", "account");

        assertNotEquals(
                original.callerScope(),
                new ScheduleVerifiedPrincipal("other", "account")
                        .callerScope()
        );

        assertNotEquals(
                original.callerScope(),
                new ScheduleVerifiedPrincipal("service", "other")
                        .callerScope()
        );
    }

    @Test
    void rejectsInvalidPrincipalComponents() {
        assertThrows(
                IllegalArgumentException.class,
                () -> new ScheduleVerifiedPrincipal(null, "account")
        );

        assertThrows(
                IllegalArgumentException.class,
                () -> new ScheduleVerifiedPrincipal("service", " ")
        );
    }

    @Test
    void attemptPermissionDoesNotImplicitlyVerifyPrincipal() {
        ScheduleAuthorization authorization = command -> { };

        assertThrows(
                AccessDeniedException.class,
                () -> authorization.verifyPrincipal(command())
        );
    }

    @Test
    void runtimeAdapterDeniesPrincipalVerification() {
        assertThrows(
                AccessDeniedException.class,
                () -> new UnavailableScheduleAuthorization()
                        .verifyPrincipal(command())
        );
    }

    private CreateScheduleCommand command() {
        return new CreateScheduleCommand(
                "untrusted-caller",
                UUID.randomUUID(),
                "synthetic-assignment",
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );
    }
}