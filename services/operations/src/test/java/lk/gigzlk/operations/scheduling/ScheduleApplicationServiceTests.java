package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.security.access.AccessDeniedException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ScheduleApplicationServiceTests {

        private final ScheduleVerifiedPrincipal principal =
            new ScheduleVerifiedPrincipal(
                    "synthetic-service",
                    "synthetic-account"
            );

    @BeforeEach
    void configureSyntheticPrincipal() {
        when(authorization.verifyPrincipal(any(CreateScheduleCommand.class)))
                .thenReturn(principal);
    }

    private final ScheduleAuthorization authorization =
            mock(ScheduleAuthorization.class);

    private final ScheduleCreationService creation =
            mock(ScheduleCreationService.class);

    private final ScheduleApplicationService application =
            new ScheduleApplicationService(authorization, creation);

    @Test
    void defaultAuthorizationDeniesWithoutPersistenceAccess() {
        var deniedApplication = new ScheduleApplicationService(
                new UnavailableScheduleAuthorization(),
                creation
        );

        assertThrows(
                AccessDeniedException.class,
                () -> deniedApplication.create(command())
        );

        verifyNoInteractions(creation);
    }

        @Test
    void suppliedCallerIdIsReplacedWithVerifiedScope() {
        CreateScheduleCommand expected = command();
        CreateScheduleCommand supplied = new CreateScheduleCommand(
                "untrusted-caller",
                expected.requestId(),
                expected.assignmentId(),
                expected.startsAt(),
                expected.endsAt(),
                expected.timeZone()
        );

        UUID id = UUID.randomUUID();
        simulatePersistence(expected, id, true);

        assertEquals(id, application.create(supplied));

        verify(authorization).verifyPrincipal(supplied);
        verify(creation).create(
                eq(expected), any(Runnable.class), any(Runnable.class)
        );
        verify(authorization).requireResultDisclosure(expected, id);
    }

    @Test
    void missingVerifiedPrincipalPreventsPersistenceAccess() {
        when(authorization.verifyPrincipal(any(CreateScheduleCommand.class)))
                .thenReturn(null);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command())
        );

        verifyNoInteractions(creation);
        verify(authorization, never()).requireAuthorizedAttempt(any());
    }

    @Test
    void changedPrincipalAfterLockPreventsCreationAndDisclosure() {
        CreateScheduleCommand command = command();
        simulatePersistence(command, UUID.randomUUID(), true);

        var changed = new ScheduleVerifiedPrincipal(
                "synthetic-service",
                "another-account"
        );

        when(authorization.verifyPrincipal(any(CreateScheduleCommand.class)))
                .thenReturn(principal, changed);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization, never()).requireNewCreation(any());
        verify(authorization, never()).requireResultDisclosure(any(), any());
    }

    @Test
    void changedPrincipalBeforeDisclosurePreventsReturningResult() {
        CreateScheduleCommand command = command();
        simulatePersistence(command, UUID.randomUUID(), false);

        var changed = new ScheduleVerifiedPrincipal(
                "another-service",
                "synthetic-account"
        );

        when(authorization.verifyPrincipal(any(CreateScheduleCommand.class)))
                .thenReturn(principal, principal, changed);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization, never()).requireResultDisclosure(any(), any());
    }

    @Test
    void newCreationChecksPermissionAndActualResultDisclosure() {
        CreateScheduleCommand command = command();
        UUID id = UUID.randomUUID();
        simulatePersistence(command, id, true);

        assertEquals(id, application.create(command));

        var order = inOrder(authorization, creation);
        order.verify(authorization).requireAuthorizedAttempt(command);
        order.verify(creation).create(
                eq(command), any(Runnable.class), any(Runnable.class)
        );
        order.verify(authorization).requireAuthorizedAttempt(command);
        order.verify(authorization).requireNewCreation(command);
        order.verify(authorization).requireResultDisclosure(command, id);
    }

    @Test
    void replaySkipsCreationPermissionButChecksDisclosure() {
        CreateScheduleCommand command = command();
        UUID id = UUID.randomUUID();
        simulatePersistence(command, id, false);

        doThrow(new AccessDeniedException("New creation denied"))
                .when(authorization).requireNewCreation(command);

        assertEquals(id, application.create(command));

        verify(authorization, times(2))
                .requireAuthorizedAttempt(command);
        verify(authorization, never()).requireNewCreation(any());
        verify(authorization).requireResultDisclosure(command, id);
    }

    @Test
    void deniedAttemptDoesNotAccessPersistence() {
        CreateScheduleCommand command = command();

        doThrow(new AccessDeniedException("Denied"))
                .when(authorization).requireAuthorizedAttempt(command);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verifyNoInteractions(creation);
        verify(authorization, never()).requireResultDisclosure(any(), any());
    }

    @Test
    void unavailableAuthorizationDoesNotAccessPersistence() {
        CreateScheduleCommand command = command();

        doThrow(new IllegalStateException("Synthetic upstream unavailable"))
                .when(authorization).requireAuthorizedAttempt(command);

        assertThrows(
                IllegalStateException.class,
                () -> application.create(command)
        );

        verifyNoInteractions(creation);
    }

    @Test
    void revokedPermissionAtRevalidationPreventsDisclosure() {
        CreateScheduleCommand command = command();
        simulatePersistence(command, UUID.randomUUID(), true);

        doNothing()
                .doThrow(new AccessDeniedException("Synthetic revocation"))
                .when(authorization).requireAuthorizedAttempt(command);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization, never()).requireNewCreation(any());
        verify(authorization, never()).requireResultDisclosure(any(), any());
    }

    @Test
    void deniedNewCreationPreventsDisclosure() {
        CreateScheduleCommand command = command();
        simulatePersistence(command, UUID.randomUUID(), true);

        doThrow(new AccessDeniedException("Creation denied"))
                .when(authorization).requireNewCreation(command);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization, never()).requireResultDisclosure(any(), any());
    }

    @Test
    void disclosureDenialPreventsReturningActualResult() {
        CreateScheduleCommand command = command();
        UUID id = UUID.randomUUID();
        simulatePersistence(command, id, false);

        doThrow(new AccessDeniedException("Disclosure denied"))
                .when(authorization).requireResultDisclosure(command, id);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization).requireResultDisclosure(command, id);
    }

    @Test
    void defaultAdditionalChecksDenyEvenIfAttemptIsAllowed() {
        // Explicitly synthetic: only the attempt check is permitted.
        ScheduleAuthorization attemptOnly = command -> { };
        CreateScheduleCommand command = command();

        assertThrows(
                AccessDeniedException.class,
                () -> attemptOnly.requireNewCreation(command)
        );

        assertThrows(
                AccessDeniedException.class,
                () -> attemptOnly.requireResultDisclosure(
                        command, UUID.randomUUID()
                )
        );
    }

    private void simulatePersistence(
            CreateScheduleCommand command,
            UUID id,
            boolean newCreation
    ) {
        when(creation.create(
                eq(command), any(Runnable.class), any(Runnable.class)
        )).thenAnswer(invocation -> {
            Runnable revalidate = invocation.getArgument(1);
            Runnable authorizeCreation = invocation.getArgument(2);

            revalidate.run();

            if (newCreation) {
                authorizeCreation.run();
            }

            return id;
        });
    }

    private CreateScheduleCommand command() {
        return new CreateScheduleCommand(
                principal.callerScope(),
                UUID.randomUUID(),
                "synthetic-assignment",
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );
    }
}