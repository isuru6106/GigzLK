package lk.gigzlk.dispute;

import java.util.List;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** Separate permissions for listing and minimal history, including empty outcomes. */
public interface DisputeLifecycleReadAuthorization {
    default DisputeAuthorization.AuthorizedCaller authorizeList(
            DisputeAuthorization.ProofReference proof, String assignmentId) {
        throw new DisputeAuthorization.UnavailableException();
    }

    default void authorizeListResult(
            DisputeAuthorization.ProofReference proof, String assignmentId,
            DisputeAuthorization.AuthorizedCaller caller, List<DisputeCaseSummary> page) {
        throw new DisputeAuthorization.UnavailableException();
    }

    default DisputeAuthorization.AuthorizedCaller authorizeHistory(
            DisputeAuthorization.ProofReference proof, UUID caseId) {
        throw new DisputeAuthorization.UnavailableException();
    }

    default void authorizeHistoryResult(
            DisputeAuthorization.ProofReference proof, UUID caseId,
            DisputeAuthorization.AuthorizedCaller caller,
            List<DisputeLifecycleReads.HistoryEntry> page) {
        throw new DisputeAuthorization.UnavailableException();
    }
}

@Component
@Profile("persistence")
class UnavailableDisputeLifecycleReadAuthorization implements DisputeLifecycleReadAuthorization { }
