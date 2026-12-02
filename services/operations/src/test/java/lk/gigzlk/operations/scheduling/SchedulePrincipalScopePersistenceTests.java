package lk.gigzlk.operations.scheduling;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class SchedulePrincipalScopePersistenceTests {

    @Autowired
    private ScheduleCreationService creation;

    @Autowired
    private JdbcTemplate jdbc;

    private final String assignment = "synthetic-" + UUID.randomUUID();

    @AfterEach
    void cleanUp() {
        jdbc.update(
                """
                DELETE FROM schedule_creation_request
                WHERE schedule_id IN (
                    SELECT id FROM work_schedule WHERE assignment_id = ?
                )
                """,
                assignment
        );

        jdbc.update(
                "DELETE FROM work_schedule WHERE assignment_id = ?",
                assignment
        );
    }

    @Test
    void samePrincipalAndRequestRecoverOriginalSchedule() {
        UUID requestId = UUID.randomUUID();

        String originalScope = SchedulePrincipalScope.encode(
                "synthetic-service",
                "synthetic-account"
        );

        UUID original = creation.create(command(originalScope, requestId));

        // Re-encoding the same identities preserves the retry namespace.
        String renewedScope = SchedulePrincipalScope.encode(
                "synthetic-service",
                "synthetic-account"
        );

        UUID recovered = creation.create(command(renewedScope, requestId));

        assertEquals(original, recovered);
        assertCounts(1);
    }

    @Test
    void differentServicesDoNotReplayEachOthersRequest() {
        assertSeparateScopes(
                SchedulePrincipalScope.encode("service-a", "account"),
                SchedulePrincipalScope.encode("service-b", "account")
        );
    }

    @Test
    void differentAccountsDoNotReplayEachOthersRequest() {
        assertSeparateScopes(
                SchedulePrincipalScope.encode("service", "account-a"),
                SchedulePrincipalScope.encode("service", "account-b")
        );
    }

    @Test
    void ambiguousComponentBoundariesRemainSeparate() {
        assertSeparateScopes(
                SchedulePrincipalScope.encode("ab", "c"),
                SchedulePrincipalScope.encode("a", "bc")
        );
    }

    private void assertSeparateScopes(String firstScope, String secondScope) {
        UUID sharedRequestId = UUID.randomUUID();

        CreateScheduleCommand first = command(firstScope, sharedRequestId);
        CreateScheduleCommand second = command(secondScope, sharedRequestId);

        UUID firstId = creation.create(first);
        UUID secondId = creation.create(second);

        assertNotEquals(firstId, secondId);
        assertEquals(firstId, creation.create(first));
        assertEquals(secondId, creation.create(second));
        assertCounts(2);
    }

    private CreateScheduleCommand command(String scope, UUID requestId) {
        return new CreateScheduleCommand(
                scope,
                requestId,
                assignment,
                Instant.parse("2026-12-03T03:30:00Z"),
                Instant.parse("2026-12-03T11:30:00Z"),
                "Asia/Colombo"
        );
    }

    private void assertCounts(int expected) {
        assertEquals(
                expected,
                jdbc.queryForObject(
                        """
                        SELECT count(*) FROM work_schedule
                        WHERE assignment_id = ?
                        """,
                        Integer.class,
                        assignment
                )
        );

        assertEquals(
                expected,
                jdbc.queryForObject(
                        """
                        SELECT count(*)
                        FROM schedule_creation_request request
                        JOIN work_schedule schedule
                          ON schedule.id = request.schedule_id
                        WHERE schedule.assignment_id = ?
                        """,
                        Integer.class,
                        assignment
                )
        );
    }
}