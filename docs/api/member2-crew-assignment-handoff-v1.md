# Crew assignment-handoff internal contract v1: Step 3.2

Baseline: origin/main eb949a0 (merged #365-#374). Status: implemented hardening of the existing internal candidate, for Members 2/4 review. No live service grant, accepting HTTP transport, assignment creation or activation is added. Crew owns staffing/coordination; Marketplace/Contract retain authoritative acceptance and assignment creation.

## Exact internal schema

[assignment-contract.ts](../../services/crew-dispatch/src/assignment-contract.ts) supplies strict validators. All UUIDs use canonical lowercase hyphenated spelling. Opaque strings remain strings, contain no controls or surrounding whitespace; no implicit integer-revision conversion.

| Object | Exact fields |
| --- | --- |
| AssignmentWork | callerScope (1..255), operationId UUID, requestId UUID, invitationId UUID, requesterId UUID, workerId UUID, roleId UUID, shiftId UUID, shiftRevision (1..100) |
| Nonterminal/rejected outcome | work (exact original echo), status: PENDING, UNKNOWN or REJECTED; no confirmation |
| Confirmed outcome | work (exact original echo), status: CONFIRMED, confirmation |
| Confirmation | assignmentId UUID, contractId UUID, assignmentRevision (1..100), acceptedContractRevision (1..100) |

Unknown/missing fields, malformed IDs, numeric/blank/trimmed revisions, extra roles/identities, changed work and unexpected state names are denied. Assignment and accepted-contract revisions remain distinct. Duplicate assignment identity is already guarded by the existing PostgreSQL unique index; operation/work/history identity remains protected by migration003 triggers. A confirmation is historical metadata from an independently trusted transport, not funding, operational readiness or a grant.

Existing browser command remains POST `/api/v1/crew/assignments`, body `{requestId,invitationId}`, UUID Idempotency-Key. Caller/account/role/worker/shift/confirmation are never accepted from its body. Reconciliation remains POST `/api/v1/crew/assignments/:operationId/reconcile`, exact empty object; lookup GET same operation path. Controllers retain strict schema/guard behavior. Default HttpAuthority, CrewAuthority and AssignmentTransport still deny; reviewed read composition does not enable assignment mutations.

Raw assignment-command JSON is verified before ordinary parsing, including query/trailing-slash aliases: max8192 bytes, strict UTF-8, no duplicate keys at any object depth, comments or trailing commas. Typed object ports cannot detect duplicate keys erased by a previous parser. `parseAssignmentOutcome(bytes, expectedWork)` supplies the same byte/duplicate checks plus exact outcome binding for a future reviewed transport; no HTTP endpoint is invented here. That future adapter must stream-cap bytes before buffering, reject redirects/compression and independently validate issuer/audience/action/resource proof; parser equality grants no authority.

## Authority, state and transaction contract

- Prepare resolves independently verified caller/account; locks original caller/operation, staffing request and exact invitation. Owner must match requester; request must be OPEN, invitation ACCEPTED_PENDING_ASSIGNMENT, and its role must belong to the same request. This is reservation consent, not authoritative assignment acceptance.
- PREPARE_ASSIGNMENT is rechecked after invitation lock waits and immediately before COMMIT; ATTEMPT and DISCLOSE remain separate checks for exact historical retries. Any denial before a confirmed commit rolls back operation, audit/history and handoff rows together. An identical retry recovers the original result; changed binding or a new operation for the invitation conflicts.
- New dispatch is owner-scoped, independently requires DISPATCH_ASSIGNMENT and binds persisted request/invitation/worker/role/shift/revision to the immutable work. Fresh dispatch requires OPEN/accepted reservation; historical lookup may reconcile the original attempted operation without reusing new-submission eligibility. No independent recovery-worker role is approved by this change.
- Each transport call follows a committed claim. A failed/uncertain claim COMMIT prevents dispatch. Once attempted, only original-operation lookup is allowed; timeout, missing result, malformed response, expired lease or denial never authorizes another submission.
- RECORD_ASSIGNMENT_OUTCOME is checked after result-row locks and again immediately before COMMIT. Denial rolls back the attempted result recording. Confirmed commit/history can remain stored if later DISCLOSE denies; withholding disclosure does not undo that commit. Existing uniqueness/lease-token/expiry checks reject duplicate assignments and stale completion.
- Authority callbacks must be local, bounded, current action/resource/session/delegation checks after waits; no network under SQL locks. A non-undefined authorization result is invalid, not a truthy grant. Missing authority denies. Explicit expiry/revocation/role fixtures test these checks; they do not implement a production grant issuer or restore fence. Checks are point-in-time, not an atomic guarantee against external revocation through physical COMMIT.

Job/assignment boundary: Crew's shiftId is NOT a Marketplace jobId or an assignmentId. The repository still has no ratified shift-to-job/accepted-offer mapping or string-to-integer Contract revision mapping. Members2/4 must review that association, producer/service identity, worker acceptance and authoritative Contract outcome before installing any live transport. No invitation acceptance is promoted to an assignment, no competing assignment store is created and no cross-job authority is inferred. Exact cross-request/shift/work mismatches fail closed; actual cross-domain Job authority remains a live-activation prerequisite.

## Bounded outcomes and safe errors

Coordinator transport deadline defaults to3000ms, explicitly configurable1..3000 for isolated tests. Optional AbortSignal reaches the transport. A non-cooperating provider cannot delay the caller past that deadline; late rejection is consumed and late confirmation cannot mutate state. Local timeout does not prove downstream non-commit. Preserve UNKNOWN/history and reconcile original operation; no retry/replacement or automatic capacity release is claimed. Leases and original work remain retained coordination evidence; aggregate worker/replica capacity and production budgets still need review.

Malformed/mismatched outcome cannot record CONFIRMED; it records only UNKNOWN original-operation metadata. This retained uncertainty journal is intentional, not a partial successful assignment write. Parser/timeout errors use ASSIGNMENT_UNAVAILABLE internally. Existing DomainErrors emits fixed INVALID_REQUEST(400), FORBIDDEN(403), NOT_FOUND(404), CONFLICT(409), DOMAIN_UNAVAILABLE(503); no provider text, credentials, SQL or PII is disclosed. Native UNKNOWN/PENDING metadata is not authoritative assignment success. No live provider/auth registration is installed.

## Evidence and remaining Step 3 gates

[Schema/wire/timeout tests](../../services/crew-dispatch/test/assignment-contract.cjs) cover exact fields, all immutable echo fields, unknown/missing/malformed/duplicate keys, oversized bytes, withheld outcomes, late completion/errors and actual parser rejection before storage. [PostgreSQL coordination tests](../../services/crew-dispatch/test/assignments.cjs) cover valid flow, owner/role/state boundaries, cross-request invitations, idempotent replay, unique assignment suppression, denied/expired/revoked authority, deterministic lock-wait revocation, final-check rollback, uncertain commits and lookup-only timeout recovery. Identity/grant/transport fixtures are synthetic around real PostgreSQL; no live BFF/Contract handoff is claimed.

Remaining: formal Crew handoff/service and Job/revision mapping acceptance; Learning delegation/custody bridge; protected local freshness/restore authority; reviewed owner/runtime provisioning; measured budgets; joint native verification; explicit activation approval. See [Step 3 readiness](member2-step3-job-worker-readiness-v1.md) and [Member 2 checklist](../project-management/member2-checklist.md).

Member 2 nine-role defaults, Learning/005/BFF, Job/Worker #374, Phase4 infra/TLS, PayHere, Notifications, Chat and metadata controls are unchanged. ML DOMAIN_ATTACHMENT_READY=False and CHAT_REDACTION_RELAY_ENABLED=false remain unchanged. This PR adds no environment flags, secrets, grant/role DDL, deployment or activation.


Verification on this increment: 95 Crew unit/HTTP/contract/PostgreSQL tests passed with zero skips/failures, including15 focused wire/schema/timeout cases. Build, typecheck, expanded source lint, both changed CJS syntax checks,7 new documentation links and whitespace passed. Fresh PostgreSQL17 owner fixtures and synthetic action/transport authority were used; no production grants or live downstream authority were tested.

Production npm audit completed with3 inherited high findings: @nestjs/platform-express via multer, multer, and zod. The dependency versions/lockfile are unchanged from baseline; this handoff PR does not claim a clean dependency audit or remediate unrelated framework changes. Hosted CI is reported separately for the published revision.
