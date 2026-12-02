package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ScheduleApplicationServiceTests {

    private final ScheduleCreationService creation =
            mock(ScheduleCreationService.class);

    @Test
    void defaultAuthorizationDeniesWithoutAccessingPersistence() {
        var application = new ScheduleApplicationService(
                new UnavailableScheduleAuthorization(),
                creation
        );

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command())
        );

        verifyNoInteractions(creation);
    }

    @Test
    void syntheticAuthorizedAttemptIsRevalidated() {
        ScheduleAuthorization authorization =
                mock(ScheduleAuthorization.class);

        CreateScheduleCommand command = command();
        UUID expected = UUID.randomUUID();

        when(creation.create(eq(command), any(Runnable.class)))
                .thenAnswer(invocation -> {
                    Runnable revalidate = invocation.getArgument(1);
                    revalidate.run();
                    return expected;
                });

        var application = new ScheduleApplicationService(
                authorization,
                creation
        );

        assertEquals(expected, application.create(command));

        var order = inOrder(authorization, creation);
        order.verify(authorization).requireAuthorizedAttempt(command);
        order.verify(creation).create(eq(command), any(Runnable.class));
        order.verify(authorization).requireAuthorizedAttempt(command);
    }

    @Test
    void deniedRetryDoesNotReachSavedResultLookup() {
        ScheduleAuthorization authorization =
                mock(ScheduleAuthorization.class);

        CreateScheduleCommand command = command();

        when(creation.create(eq(command), any(Runnable.class)))
                .thenAnswer(invocation -> {
                    Runnable revalidate = invocation.getArgument(1);
                    revalidate.run();
                    return UUID.randomUUID();
                });

        var application = new ScheduleApplicationService(
                authorization,
                creation
        );

        application.create(command);

        doThrow(new AccessDeniedException("Denied"))
                .when(authorization)
                .requireAuthorizedAttempt(command);

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization, times(3))
                .requireAuthorizedAttempt(command);
        verify(creation, times(1))
                .create(eq(command), any(Runnable.class));
    }

    @Test
    void unavailableAuthorizationPreventsPersistenceAccess() {
        ScheduleAuthorization authorization =
                mock(ScheduleAuthorization.class);
        CreateScheduleCommand command = command();

        doThrow(new IllegalStateException("Synthetic upstream unavailable"))
                .when(authorization)
                .requireAuthorizedAttempt(command);

        var application = new ScheduleApplicationService(
                authorization,
                creation
        );

        assertThrows(
                IllegalStateException.class,
                () -> application.create(command)
        );

        verifyNoInteractions(creation);
    }

    @Test
    void revalidationDenialPreventsReturningAResult() {
        ScheduleAuthorization authorization =
                mock(ScheduleAuthorization.class);
        CreateScheduleCommand command = command();

        doNothing()
                .doThrow(new AccessDeniedException("Synthetic revocation"))
                .when(authorization)
                .requireAuthorizedAttempt(command);

        when(creation.create(eq(command), any(Runnable.class)))
                .thenAnswer(invocation -> {
                    Runnable revalidate = invocation.getArgument(1);
                    revalidate.run();
                    return UUID.randomUUID();
                });

        var application = new ScheduleApplicationService(
                authorization,
                creation
        );

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verify(authorization, times(2))
                .requireAuthorizedAttempt(command);
    }

    private CreateScheduleCommand command() {
        return new CreateScheduleCommand(
                "synthetic-principal",
                UUID.randomUUID(),
                "synthetic-assignment",
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );
    }
}