package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.verifyNoInteractions;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ScheduleAuthorizationWiringTests {

    @Autowired
    private ScheduleApplicationService application;

    @Autowired
    private ScheduleAuthorization authorization;

    @MockitoBean
    private ScheduleCreationService creation;

    @Test
    void runtimeAdapterDeniesWithoutCallingPersistence() {
        assertInstanceOf(
                UnavailableScheduleAuthorization.class,
                authorization
        );

        CreateScheduleCommand command = new CreateScheduleCommand(
                "synthetic-principal",
                UUID.randomUUID(),
                "synthetic-assignment",
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );

        assertThrows(
                AccessDeniedException.class,
                () -> application.create(command)
        );

        verifyNoInteractions(creation);
    }
}