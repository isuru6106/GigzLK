package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.verifyNoInteractions;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ScheduleReadAuthorizationWiringTests {

    @Autowired
    private ScheduleReadAuthorization authorization;

    @Autowired
    private ScheduleReadService service;

    @Autowired
    private ApplicationContext context;

    @MockitoBean
    private ScheduleSummaryRepository repository;

    @Test
    void runtimeUsesDefaultDenialBeforeRepositoryAccess() {
        assertTrue(context.getBeansOfType(ParticipantScheduleReadPolicy.class).isEmpty());
        assertTrue(context.getBeansOfType(ScheduleReadPermissions.class).isEmpty());
        assertInstanceOf(
                UnavailableScheduleReadAuthorization.class,
                authorization
        );

        assertThrows(
                AccessDeniedException.class,
                () -> service.list(query())
        );

        verifyNoInteractions(repository);
    }

    @Test
    void runtimeDeniesDisclosureIncludingEmptyResults() {
        assertThrows(
                AccessDeniedException.class,
                () -> authorization.requireAuthorizedDisclosure(
                        new ScheduleVerifiedPrincipal(
                                "synthetic-service", "synthetic-account"
                        ),
                        query(),
                        List.of()
                )
        );

        verifyNoInteractions(repository);
    }

    private ScheduleListQuery query() {
        return new ScheduleListQuery(
                "synthetic-assignment",
                Instant.parse("2026-12-03T00:00:00Z"),
                Instant.parse("2026-12-04T00:00:00Z")
        );
    }
}
