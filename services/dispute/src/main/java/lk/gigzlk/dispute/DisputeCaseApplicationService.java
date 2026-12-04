package lk.gigzlk.dispute;

import java.util.Objects;
import java.util.UUID;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/**
 * Internal application boundary for case mutations and saved-result replay.
 *
 * No business HTTP routes or live authentication adapters are enabled.
 * The default authorization adapter reports unavailable.
 *
 * The idempotent persistence coordinator owns its transaction.
 * Do not add an outer transaction around this application service.
 *
 * New-mutation authorization runs after the scoped idempotency lock and
 * saved-result lookup. It does not atomically fence external session,
 * permission or domain changes before commit.
 */
@Service
@Profile("persistence")
public class DisputeCaseApplicationService {

    private final DisputeAuthorization authorization;
    private final DisputeIdempotentMutations mutations;

    public DisputeCaseApplicationService(
            DisputeAuthorization authorization,
            DisputeIdempotentMutations mutations) {

        this.authorization = Objects.requireNonNull(
            authorization, "authorization"
        );
        this.mutations = Objects.requireNonNull(mutations, "mutations");
    }

    public DisputeCaseRepository.MutationResult openCase(
            DisputeAuthorization.ProofReference proof,
            UUID idempotencyKey,
            String assignmentId,
            String reasonCode,
            String description,
            UUID correlationId) {

        requireProof(proof);
        Objects.requireNonNull(idempotencyKey, "idempotencyKey");
        Objects.requireNonNull(correlationId, "correlationId");
        requireTarget(assignmentId);

        var operation = DisputeAuthorization.Operation.OPEN_CASE;

        var caller = requireCaller(
            authorization.authorizeAttempt(
                proof, operation, assignmentId
            )
        );

        var result = Objects.requireNonNull(
            mutations.openCase(
                caller.callerScope(),
                idempotencyKey,
                assignmentId,
                caller.accountId(),
                reasonCode,
                description,
                correlationId,
                () -> authorization.authorizeNewMutation(
                    proof,
                    operation,
                    assignmentId,
                    caller
                )
            ),
            "mutation result"
        );

        requireResultCase(result);

        authorization.authorizeResult(
            proof,
            operation,
            assignmentId,
            caller,
            result.caseId()
        );

        return result;
    }

    public DisputeCaseRepository.MutationResult startReview(
            DisputeAuthorization.ProofReference proof,
            UUID idempotencyKey,
            UUID caseId,
            long expectedVersion,
            UUID correlationId) {

        requireProof(proof);
        Objects.requireNonNull(idempotencyKey, "idempotencyKey");
        Objects.requireNonNull(caseId, "caseId");
        Objects.requireNonNull(correlationId, "correlationId");

        var operation = DisputeAuthorization.Operation.START_REVIEW;
        String targetId = caseId.toString();

        var caller = requireCaller(
            authorization.authorizeAttempt(
                proof, operation, targetId
            )
        );

        var result = Objects.requireNonNull(
            mutations.startReview(
                caller.callerScope(),
                idempotencyKey,
                caseId,
                expectedVersion,
                caller.accountId(),
                correlationId,
                () -> authorization.authorizeNewMutation(
                    proof,
                    operation,
                    targetId,
                    caller
                )
            ),
            "mutation result"
        );

        requireResultCase(result);

        if (!caseId.equals(result.caseId())) {
            throw new IllegalStateException(
                "Mutation result does not match the requested case"
            );
        }

        authorization.authorizeResult(
            proof,
            operation,
            targetId,
            caller,
            result.caseId()
        );

        return result;
    }

    public DisputeCaseRepository.MutationResult requestResponse(
            DisputeAuthorization.ProofReference proof,
            UUID idempotencyKey,
            UUID caseId,
            long expectedVersion,
            String requestedAccountId,
            UUID correlationId) {

        requireProof(proof);
        Objects.requireNonNull(idempotencyKey, "idempotencyKey");
        Objects.requireNonNull(caseId, "caseId");
        Objects.requireNonNull(correlationId, "correlationId");

        var operation = DisputeAuthorization.Operation.REQUEST_RESPONSE;
        String targetId = caseId.toString();

        var caller = requireCaller(
            authorization.authorizeAttempt(
                proof, operation, targetId
            )
        );

        var result = Objects.requireNonNull(
            mutations.requestResponse(
                caller.callerScope(),
                idempotencyKey,
                caseId,
                expectedVersion,
                caller.accountId(),
                requestedAccountId,
                correlationId,
                () -> {
                    authorization.authorizeNewMutation(
                        proof,
                        operation,
                        targetId,
                        caller
                    );
                    authorization.authorizeResponseRecipient(
                        proof, caseId, caller, requestedAccountId
                    );
                }
            ),
            "mutation result"
        );

        requireResultCase(result);

        if (!caseId.equals(result.caseId())) {
            throw new IllegalStateException(
                "Mutation result does not match the requested case"
            );
        }

        authorization.authorizeResult(
            proof,
            operation,
            targetId,
            caller,
            result.caseId()
        );

        return result;
    }

    public DisputeCaseRepository.MutationResult respond(
            DisputeAuthorization.ProofReference proof, UUID key, UUID caseId,
            long version, UUID requestId, String text, UUID correlationId) {
        return lifecycle(proof, key, new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.RESPOND, caseId, version, requestId, text, null
        ), correlationId);
    }

    public DisputeCaseRepository.MutationResult resolve(
            DisputeAuthorization.ProofReference proof, UUID key, UUID caseId,
            long version, String outcomeCode, String rationale, UUID correlationId) {
        return lifecycle(proof, key, new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.RESOLVE, caseId, version, null, rationale, outcomeCode
        ), correlationId);
    }

    public DisputeCaseRepository.MutationResult withdraw(
            DisputeAuthorization.ProofReference proof, UUID key, UUID caseId,
            long version, String rationale, UUID correlationId) {
        return lifecycle(proof, key, new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.WITHDRAW, caseId, version, null, rationale, null
        ), correlationId);
    }

    public DisputeCaseRepository.MutationResult close(
            DisputeAuthorization.ProofReference proof, UUID key, UUID caseId,
            long version, String rationale, UUID correlationId) {
        return lifecycle(proof, key, new DisputeLifecycleMutation(
            DisputeAuthorization.Operation.CLOSE, caseId, version, null, rationale, null
        ), correlationId);
    }

    private DisputeCaseRepository.MutationResult lifecycle(
            DisputeAuthorization.ProofReference proof, UUID key,
            DisputeLifecycleMutation command, UUID correlationId) {

        requireProof(proof);
        Objects.requireNonNull(key, "key");
        Objects.requireNonNull(correlationId, "correlationId");
        String target = command.caseId().toString();
        var caller = requireCaller(authorization.authorizeAttempt(proof, command.operation(), target));
        var result = Objects.requireNonNull(mutations.lifecycle(
            caller.callerScope(), key, command, caller.accountId(), correlationId,
            () -> authorization.authorizeNewMutation(proof, command.operation(), target, caller)
        ), "mutation result");
        if (!command.caseId().equals(result.caseId())) {
            throw new IllegalStateException("Mutation result does not match the requested case");
        }
        authorization.authorizeResult(proof, command.operation(), target, caller, result.caseId());
        return result;
    }

    private static void requireProof(
            DisputeAuthorization.ProofReference proof) {

        if (proof == null) {
            throw new DisputeAuthorization.DeniedException();
        }
    }

    private static DisputeAuthorization.AuthorizedCaller requireCaller(
            DisputeAuthorization.AuthorizedCaller caller) {

        if (caller == null) {
            throw new DisputeAuthorization.UnavailableException();
        }

        return caller;
    }

    private static void requireResultCase(
            DisputeCaseRepository.MutationResult result) {

        if (result.caseId() == null) {
            throw new IllegalStateException(
                "Mutation result is missing its case identity"
            );
        }
    }

    private static void requireTarget(String targetId) {
        if (targetId == null
                || targetId.isBlank()
                || targetId.indexOf('\0') >= 0) {

            throw new IllegalArgumentException(
                "assignmentId must contain valid nonblank text"
            );
        }
    }
}