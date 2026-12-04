package lk.gigzlk.operations.completion;

import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import lk.gigzlk.operations.scheduling.ScheduleVerifiedPrincipal;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class WorkCompletionServiceTests {
    private static final String WORK_REFERENCE = "demo-artifact";
    private static final ScheduleVerifiedPrincipal WORKER =
            new ScheduleVerifiedPrincipal("synthetic-service", "synthetic-worker");
    private static final ScheduleVerifiedPrincipal PUBLISHER =
            new ScheduleVerifiedPrincipal("synthetic-service", "synthetic-publisher");

    @Autowired private WorkCompletionService defaultService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;

    private final String assignment = "synthetic-completion-" + UUID.randomUUID();
    private final TestAuthorization authorization = new TestAuthorization();

    @AfterEach
    void cleanUp() {
        jdbc.update("DELETE FROM work_submission WHERE assignment_id = ?", assignment);
    }

    @Test
    void runtimeDeniesBothOperationsAndSubmissionsRequireBoundedReferences() {
        assertThrows(AccessDeniedException.class, () -> defaultService.submit(assignment, WORK_REFERENCE));
        assertThrows(AccessDeniedException.class, () -> defaultService.approve(UUID.randomUUID()));
        assertThrows(IllegalArgumentException.class, () -> service().submit(assignment, " "));
        assertThrows(IllegalArgumentException.class, () -> service().submit(assignment, "x".repeat(201)));
        assertEquals(0, submissionCount());
    }

    @Test
    void repeatsReturnSavedSubmissionAndPublisherApproval() {
        var service = service();
        var submission = service.submit(assignment, WORK_REFERENCE);
        assertEquals(assignment, submission.assignmentId());
        assertEquals(WORKER.accountIdentity(), submission.workerIdentity());
        assertEquals(WORK_REFERENCE, submission.workReference());
        assertNull(submission.approvedAt());
        assertEquals(submission, service.submit(assignment, WORK_REFERENCE));
        assertThrows(IllegalStateException.class, () -> service.submit(assignment, "different"));

        var approved = service.approve(submission.id());
        assertEquals(PUBLISHER.accountIdentity(), approved.publisherIdentity());
        assertFalse(approved.approvedAt().isBefore(submission.submittedAt()));
        assertEquals(approved, service.approve(submission.id()));
        assertEquals(approved, service.submit(assignment, WORK_REFERENCE));
        assertEquals(1, submissionCount());
    }

    @Test
    void approvalRequiresAnExistingSubmissionAndExplicitPublisherPermission() {
        var service = service();
        assertThrows(AccessDeniedException.class, () -> service.approve(UUID.randomUUID()));
        var submission = service.submit(assignment, WORK_REFERENCE);
        authorization.publisher = WORKER;
        assertThrows(AccessDeniedException.class, () -> service.approve(submission.id()));
        authorization.publisher = PUBLISHER;
        authorization.approvalAllowed = false;
        assertThrows(AccessDeniedException.class, () -> service.approve(submission.id()));
        assertNull(service.submit(assignment, WORK_REFERENCE).approvedAt());

        authorization.approvalAllowed = true;
        service.approve(submission.id());
        authorization.approvalAllowed = false;
        assertThrows(AccessDeniedException.class, () -> service.approve(submission.id()));
    }

    @Test
    void approvalIsBoundToTheExactSubmissionAndOriginalPublisher() {
        var service = service();
        var original = service.submit(assignment, WORK_REFERENCE);
        authorization.worker = new ScheduleVerifiedPrincipal("synthetic-service", "second-worker");
        var other = service.submit(assignment, WORK_REFERENCE);
        assertNotEquals(original.id(), other.id());
        service.approve(original.id());
        assertNull(service.submit(assignment, WORK_REFERENCE).approvedAt());
        authorization.publisher = new ScheduleVerifiedPrincipal("synthetic-service", "second-publisher");
        assertThrows(IllegalStateException.class, () -> service.approve(original.id()));
        assertEquals(2, submissionCount());
    }

    @Test
    void concurrentApprovalsReturnOneStoredResult() throws Exception {
        var service = service();
        var submission = service.submit(assignment, WORK_REFERENCE);
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<WorkSubmission> approve = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                return service.approve(submission.id());
            };
            var first = workers.submit(approve);
            var second = workers.submit(approve);
            boolean bothReady = ready.await(5, TimeUnit.SECONDS);
            start.countDown();
            assertTrue(bothReady);
            var result = first.get(5, TimeUnit.SECONDS);
            assertNotNull(result.approvedAt());
            assertEquals(result, second.get(5, TimeUnit.SECONDS));
            assertEquals(result, service.approve(submission.id()));
        }
        assertEquals(1, submissionCount());
    }

    private int submissionCount() {
        return jdbc.queryForObject("SELECT count(*) FROM work_submission WHERE assignment_id = ?",
                Integer.class, assignment);
    }

    private WorkCompletionService service() {
        return new WorkCompletionService(jdbc, authorization, transactionManager);
    }

    private final class TestAuthorization implements WorkCompletionAuthorization {
        private ScheduleVerifiedPrincipal worker = WORKER;
        private ScheduleVerifiedPrincipal publisher = PUBLISHER;
        private boolean approvalAllowed = true;

        @Override
        public ScheduleVerifiedPrincipal requireSubmissionAuthority(String assignmentId, String workReference) {
            assertEquals(assignment, assignmentId);
            return worker;
        }

        @Override
        public ScheduleVerifiedPrincipal requireApprovalAttempt(UUID submissionId) {
            return publisher;
        }

        @Override
        public void requirePublisherApproval(ScheduleVerifiedPrincipal caller, WorkSubmission submission) {
            assertEquals(assignment, submission.assignmentId());
            assertEquals(publisher, caller);
            if (!approvalAllowed) {
                throw new AccessDeniedException("Synthetic publisher denial");
            }
        }
    }
}