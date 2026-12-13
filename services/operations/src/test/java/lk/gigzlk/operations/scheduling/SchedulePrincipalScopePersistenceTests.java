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

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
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

        @Test
        void applicationRetryWithFreshPrincipalObjectRecoversOriginalResult() {
            UUID requestId = UUID.randomUUID();

            var firstApplication = syntheticApplication(
                    new ScheduleVerifiedPrincipal("service-a", "account-a"),
                    true
            );

            UUID original = firstApplication.create(
                    command("untrusted-original-caller", requestId)
            );

            // A fresh adapter and principal object retain the same stable identity.
            // Denying new creation also proves this retry uses the saved result.
            var retryApplication = syntheticApplication(
                    new ScheduleVerifiedPrincipal("service-a", "account-a"),
                    false
            );

            UUID recovered = retryApplication.create(
                    command("different-untrusted-caller", requestId)
            );

            assertEquals(original, recovered);
            assertCounts(1);
        }

        @Test
        void anotherServiceCannotReplayThroughSuppliedOwnerScope() {
            assertApplicationIsolation(
                    new ScheduleVerifiedPrincipal("service-a", "account-a"),
                    new ScheduleVerifiedPrincipal("service-b", "account-a")
            );
        }

        @Test
        void anotherAccountCannotReplayThroughSuppliedOwnerScope() {
            assertApplicationIsolation(
                    new ScheduleVerifiedPrincipal("service-a", "account-a"),
                    new ScheduleVerifiedPrincipal("service-a", "account-b")
            );
        }

        private void assertApplicationIsolation(
                ScheduleVerifiedPrincipal owner,
                ScheduleVerifiedPrincipal other
        ) {
            UUID requestId = UUID.randomUUID();

            var ownerApplication = syntheticApplication(owner, true);
            UUID original = ownerApplication.create(
                    command("untrusted-caller", requestId)
            );

            // Supply the owner's exact scope, but independently verify as another
            // principal. Its namespace has no saved result, so creation is denied.
            var otherApplication = syntheticApplication(other, false);

            assertThrows(
                    org.springframework.security.access.AccessDeniedException.class,
                    () -> otherApplication.create(
                            command(owner.callerScope(), requestId)
                    )
            );

            assertCounts(1);

            UUID recovered = syntheticApplication(owner, false).create(
                    command("untrusted-retry-caller", requestId)
            );

            assertEquals(original, recovered);
            assertCounts(1);
        }

        private ScheduleApplicationService syntheticApplication(
                ScheduleVerifiedPrincipal principal,
                boolean allowNewCreation
        ) {
            ScheduleAuthorization authorization = new ScheduleAuthorization() {
                @Override
                public ScheduleVerifiedPrincipal verifyPrincipal(
                        CreateScheduleCommand attempt
                ) {
                    return principal;
                }

                @Override
                public void requireAuthorizedAttempt(
                        CreateScheduleCommand attempt
                ) {
                    assertEquals(principal.callerScope(), attempt.callerId());
                }

                @Override
                public void requireNewCreation(CreateScheduleCommand attempt) {
                    if (!allowNewCreation) {
                        throw new org.springframework.security.access
                                .AccessDeniedException(
                                        "Synthetic new creation denied"
                                );
                    }
                }

                @Override
                public void requireResultDisclosure(
                        CreateScheduleCommand attempt,
                        UUID scheduleId
                ) {
                    UUID ownedResult = jdbc.queryForObject(
                            """
                            SELECT schedule_id
                            FROM schedule_creation_request
                            WHERE caller_id = ? AND request_id = ?
                            """,
                            UUID.class,
                            principal.callerScope(),
                            attempt.requestId()
                    );

                    assertEquals(ownedResult, scheduleId);
                }
            };

            return new ScheduleApplicationService(authorization, creation);
        }

    private void assertSeparateScopes(String firstScope, String secondScope) {
        UUID sharedRequestId = UUID.randomUUID();

        CreateScheduleCommand first = command(firstScope, sharedRequestId);
        CreateScheduleCommand second = new CreateScheduleCommand(secondScope,sharedRequestId,assignment,first.endsAt(),first.endsAt().plusSeconds(3600),first.timeZone());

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