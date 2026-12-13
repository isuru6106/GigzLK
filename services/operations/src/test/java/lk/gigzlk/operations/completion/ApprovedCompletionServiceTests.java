package lk.gigzlk.operations.completion;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@org.springframework.context.annotation.Import(lk.gigzlk.operations.scheduling.SyntheticSchedules.Configuration.class)
@SpringBootTest
@ActiveProfiles("test")
class ApprovedCompletionServiceTests {
    private static final String WORKER = "synthetic-completion-worker";
    private static final String PUBLISHER = "synthetic-completion-publisher";
    private static final Instant APPROVAL = Instant.parse("2026-12-04T09:30:00Z");
    private static final ScheduleVerifiedPrincipal PRINCIPAL =
            new ScheduleVerifiedPrincipal("synthetic-payment-service", PUBLISHER);

    @Autowired private ApprovedCompletionService defaultService;
    @Autowired private JdbcTemplate jdbc;

    private final String assignment = "synthetic-completion-proof-" + UUID.randomUUID();

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM work_submission WHERE assignment_id = ?", assignment);
    }

    @Test
    void returnsOnlyMinimalMetadataForAnExactApprovedBinding() {
        UUID id = fixture(WORKER, PUBLISHER);
        assertEquals(Optional.of(new ApprovedCompletion(id, APPROVAL)), service(allow()).findApproved(query(id)));
    }

    @Test
    void rejectsWrongBindingsAndNeverSubstitutesAnotherWorkersApprovedSubmission() {
        UUID approved = fixture(WORKER, PUBLISHER);
        String otherWorker = "another-worker";
        UUID pending = fixture(otherWorker, null);
        var service = service(allow());
        for (var query : List.of(
                new ApprovedCompletionQuery(approved, assignment + "-other", WORKER, PUBLISHER),
                new ApprovedCompletionQuery(approved, assignment, otherWorker, PUBLISHER),
                new ApprovedCompletionQuery(approved, assignment, WORKER, "another-publisher"),
                new ApprovedCompletionQuery(pending, assignment, otherWorker, PUBLISHER),
                query(UUID.randomUUID())
        )) {
            assertTrue(service.findApproved(query).isEmpty());
        }
    }

    @Test
    void runtimeDenialPrecedesStorageAccessAndMalformedIdentitiesAreRejected() {
        UUID id = UUID.randomUUID();
        assertThrows(AccessDeniedException.class, () -> defaultService.findApproved(query(id)));
        var inaccessibleDb = mock(JdbcTemplate.class);
        var denied = new ApprovedCompletionService(inaccessibleDb, new ApprovedCompletionAuthorization() { });
        assertThrows(AccessDeniedException.class, () -> denied.findApproved(query(id)));
        verifyNoInteractions(inaccessibleDb);
        assertThrows(IllegalArgumentException.class,
                () -> new ApprovedCompletionQuery(id, assignment, " " + WORKER, PUBLISHER));
        assertThrows(IllegalArgumentException.class,
                () -> new ApprovedCompletionQuery(id, assignment, "あ".repeat(400), PUBLISHER));
    }

    @Test
    void disclosureDenialAppliesToBothApprovedAndEmptyOutcomes() {
        UUID id = fixture(WORKER, PUBLISHER);
        var checks = new AtomicInteger();
        var service = service(new ApprovedCompletionAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedLookup(ApprovedCompletionQuery query) {
                return PRINCIPAL;
            }

            @Override
            public void requireAuthorizedDisclosure(
                    ScheduleVerifiedPrincipal principal, ApprovedCompletionQuery query,
                    Optional<ApprovedCompletion> result
            ) {
                assertEquals(PRINCIPAL, principal);
                assertEquals(id.equals(query.submissionId()), result.isPresent());
                checks.incrementAndGet();
                throw new AccessDeniedException("Synthetic disclosure denial");
            }
        });
        assertThrows(AccessDeniedException.class, () -> service.findApproved(query(id)));
        assertThrows(AccessDeniedException.class, () -> service.findApproved(query(UUID.randomUUID())));
        assertEquals(2, checks.get());
    }

    @Test
    void changedPrincipalCannotRecoverApproval() {
        UUID id = fixture(WORKER, PUBLISHER);
        var checks = new AtomicInteger();
        var service = service(new ApprovedCompletionAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedLookup(ApprovedCompletionQuery query) {
                return checks.incrementAndGet() == 1 ? PRINCIPAL
                        : new ScheduleVerifiedPrincipal(PRINCIPAL.serviceIdentity(), "other-account");
            }

            @Override
            public void requireAuthorizedDisclosure(
                    ScheduleVerifiedPrincipal principal, ApprovedCompletionQuery query,
                    Optional<ApprovedCompletion> result
            ) {
                fail("A changed principal cannot receive a disclosure decision");
            }
        });
        assertThrows(AccessDeniedException.class, () -> service.findApproved(query(id)));
        assertEquals(2, checks.get());
    }

    private UUID fixture(String worker, String publisher) {
        UUID id = UUID.randomUUID();
        OffsetDateTime approvedAt = APPROVAL.atOffset(ZoneOffset.UTC);
        jdbc.update("""
                INSERT INTO work_submission (
                    id, assignment_id, worker_identity, work_reference, submitted_at, publisher_identity, approved_at
                ) VALUES (?, ?, ?, 'synthetic-artifact', ?, ?, ?)
                """, id, assignment, worker, approvedAt.minusMinutes(1), publisher, publisher == null ? null : approvedAt);
        return id;
    }

    private ApprovedCompletionQuery query(UUID id) {
        return new ApprovedCompletionQuery(id, assignment, WORKER, PUBLISHER);
    }

    private ApprovedCompletionService service(ApprovedCompletionAuthorization authorization) {
        return new ApprovedCompletionService(jdbc, authorization);
    }

    private static ApprovedCompletionAuthorization allow() {
        return new ApprovedCompletionAuthorization() {
            @Override
            public ScheduleVerifiedPrincipal requireAuthorizedLookup(ApprovedCompletionQuery query) {
                return PRINCIPAL;
            }

            @Override
            public void requireAuthorizedDisclosure(
                    ScheduleVerifiedPrincipal principal, ApprovedCompletionQuery query,
                    Optional<ApprovedCompletion> result
            ) {
                assertEquals(PRINCIPAL, principal);
            }
        };
    }
}