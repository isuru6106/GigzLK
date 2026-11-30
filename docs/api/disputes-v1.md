# Dispute API v1 - proposed contract

Status: PROPOSED - pending cross-member review.
Owner: Member 4.
Updated: 30 November 2026.

Related foundation: ../architecture/dispute-foundation-v1.md

No HTTP routes or live integrations are implemented by this document.
All paths, limits, states and operation semantics below are proposals.

## 1. Access boundary

The marketplace and admin BFFs are proposed browser-facing callers.

Derive identity from validated authentication.
Do not accept caller-supplied actor IDs, roles or administrative authority.

Authorize every operation and returned resource.
Case IDs, assignment IDs and pagination cursors grant no authority.

Required assignment membership and contract context come from reviewed
Member 2 interfaces. Administrative permissions and MFA requirements
must be agreed before administrative operations are enabled.

Unknown or unavailable required authorization context denies disclosure
and prevents mutation.

Responses containing dispute information require Cache-Control: no-store.

## 2. Proposed operations

| Operation | Method and path | Proposed actor |
|---|---|---|
| Open case | POST /api/v1/disputes | Authorized assignment participant |
| List accessible cases | GET /api/v1/disputes | Authorized participant or administrator |
| Read case | GET /api/v1/disputes/{disputeId} | Authorized participant or administrator |
| Add response | POST /api/v1/disputes/{disputeId}/responses | Authorized case participant |
| Start review | POST /api/v1/disputes/{disputeId}/review | Authorized administrator |
| Request response | POST /api/v1/disputes/{disputeId}/response-requests | Authorized administrator |
| Record decision | POST /api/v1/disputes/{disputeId}/decisions | Authorized administrator |
| Withdraw case | POST /api/v1/disputes/{disputeId}/withdrawal | Opener, subject to reviewed rules |
| Close case | POST /api/v1/disputes/{disputeId}/closure | Authorized administrator |

Administrator access must be explicitly scoped.
An administrator role alone must not imply unrestricted evidence access.

Evidence uploads and financial-execution commands are excluded.

## 3. Proposed case lifecycle

Proposed case states:

- OPEN
- UNDER_REVIEW
- AWAITING_RESPONSE
- RESOLVED
- WITHDRAWN
- CLOSED

These states and transitions require product/domain review.

| Current state | Action and actor | Prerequisites | Result | Durable side effects |
|---|---|---|---|---|
| No case | Participant opens | Authorized assignment; agreed eligibility/deadline; active-case rule satisfied | OPEN | Case, history, idempotency result and outbox event |
| OPEN | Administrator starts review | Authorized administrator; matching version | UNDER_REVIEW | History and outbox event |
| UNDER_REVIEW | Administrator requests response | Authorized recipient; matching version | AWAITING_RESPONSE | Response request, history and outbox event |
| AWAITING_RESPONSE | Participant responds | Authorized requested participant; matching version | UNDER_REVIEW | Response, history and outbox event |
| OPEN or UNDER_REVIEW | Participant adds response | Authorized participant; matching version | Same state | Response, history and outbox event |
| UNDER_REVIEW | Administrator records decision | Required review context; matching version | RESOLVED | Immutable decision, history and outbox event |
| OPEN | Opener withdraws | Withdrawal permitted; matching version | WITHDRAWN | History and outbox event |
| RESOLVED or WITHDRAWN | Administrator closes | Reviewed closure prerequisites satisfied; matching version | CLOSED | History and outbox event |

Other transitions are unavailable under this proposal.
Reopening and withdrawal after review starts remain OPEN decisions.

An unanswered response request does not automatically resolve the case,
execute a financial action or impose a penalty.

A proposed active case is OPEN, UNDER_REVIEW or AWAITING_RESPONSE.
One active case per assignment requires a database constraint protecting
concurrent creation if the team accepts this product rule.

## 4. Proposed requests

Open-case fields:

- assignmentId: required canonical assignment identifier.
- reasonCode: required value from a reviewed reason-code vocabulary.
- description: required bounded plain text.

Do not accept payment amounts, participant ownership claims or evidence URLs
as authoritative open-case inputs.

Response fields:

- expectedVersion: required current case version.
- text: required bounded plain text.
- responseRequestId: required when answering a specific response request.

Decision fields:

- expectedVersion: required current case version.
- outcomeCode: required value from a reviewed decision vocabulary.
- rationale: required bounded plain text.

Other mutation requests include expectedVersion and a bounded rationale
where the reviewed operation requires one.

Proposed text limits:

- Case description: 1-4000 characters.
- Response text: 1-4000 characters.
- Decision rationale: 1-4000 characters.
- Withdrawal/closure rationale: 1-2000 characters.

Reject unknown properties and blank required text.
Treat descriptions and responses as untrusted plain text.

Identifier formats, maximum lengths, version serialization and exact
reason/outcome vocabularies remain OPEN.

## 5. Proposed case response

Common fields:

- disputeId
- assignmentId
- status
- version
- createdAt
- updatedAt
- financialCoordination

Additional descriptions, responses, decisions and participant references
are returned only under an agreed field-level disclosure policy.

Separate participant-visible content from restricted administrator notes.
Do not expose internal notes through general case responses.

Timestamps use UTC ISO 8601.

Financial coordination must remain separate from the case lifecycle.
Until an authorized Payment integration exists, return an explicit
UNAVAILABLE capability state.

Do not describe unavailable integration as NOT_REQUIRED or as a confirmed
hold, refund or release.

## 6. Listing proposal

Proposed default limit: 20.
Proposed maximum limit: 100.

Use deterministic cursor ordering with a unique tie-breaker.
Authorize each page and its returned records.

Cursor binding, expiry, integrity protection, filters and list response
schema require agreement before implementation.

Do not expose inaccessible case counts or infer authorization from cursors.

## 7. Idempotency and concurrency

Require an Idempotency-Key for mutation requests.

Scope durable keys to the validated caller identity and operation.
Include the target resource and canonical request payload in the binding.

- Same key and same payload: return the original committed result.
- Same key and different payload: return 409.
- Concurrent use of the same key: execute at most one committed mutation.
- Stale expectedVersion: return 409 without applying the transition.

Recheck authorization before disclosing a stored retry result.

Persist mutation, history, idempotency result and outbox entries atomically
in the Dispute database.

Key syntax, retention, in-progress responses and recovery behavior remain
OPEN. Keys are not authorization credentials.

External Payment operations require separate stable caller-scoped
operation identifiers and reviewed reconciliation semantics.

## 8. Financial coordination

A case decision does not execute a refund or release.

Payment owns financial eligibility, commission, ledger records and execution.
Dispute must not access Payment's private tables.

A reviewed integration must distinguish:

- PENDING
- CONFIRMED
- REJECTED
- UNKNOWN

These describe an individual financial operation, not the case status.
CONFIRMED must identify the specific action Payment confirmed.

An unknown result requires lookup/reconciliation using the same operation
identity. Do not create a new financial command merely because a response
was lost.

Payment contract review must cover concurrent hold/release/refund handling,
assignment/payment binding and required authority.

No Payment route is assumed to exist by this proposal.

## 9. Proposed HTTP outcomes

| Status | Meaning |
|---|---|
| 200 | Successful read or completed mutation |
| 201 | New case or response durably created |
| 400 | Invalid request |
| 401 | Missing or invalid authentication |
| 403 | Authenticated caller lacks permission, where disclosure permits |
| 404 | Missing resource or deliberately concealed inaccessible resource |
| 409 | Version, lifecycle, active-case or idempotency conflict |
| 413 | Request exceeds configured size limits |
| 429 | Rate limit exceeded |
| 503 | Required dependency unavailable or capability not enabled |

The missing-versus-inaccessible policy requires joint review.
Dependency failure must not be disguised as a missing resource or empty list.

Errors contain:

- code: stable documented error code.
- message: safe user-facing explanation.
- requestId: opaque troubleshooting reference.

Do not include credentials, raw dependency responses, evidence content,
private membership data or stack traces.

## 10. Events and notifications

State changes write minimal versioned events to a transactional outbox.
Broker delivery occurs after the database transaction commits.

Event IDs remain stable across retries.
Consumers must deduplicate durably.

Draft event types and Notification consumer contracts require Member 3 review.
Notification delivery failure does not roll back a committed case transition.

Do not send email directly from Dispute.
Do not include case descriptions, responses, evidence or signed URLs in events.

## 11. Open decisions before live implementation

- Canonical identifiers and version representation.
- Assignment eligibility, deadlines and post-release disputes.
- Active-case definition and uniqueness exceptions.
- Withdrawal, closure and reopening rules.
- Administrator authority and MFA requirements.
- Reason/outcome code vocabularies.
- Field-level disclosure and restricted notes.
- Domain context freshness and withdrawal races.
- Pagination and idempotency retention.
- Payment integration and financial reconciliation.
- Notification event schemas and delivery requirements.
- Evidence access, scanning, retention and deletion.
- Rate limits, request-size limits and operational recovery.

This proposal does not approve live integration or enable financial actions.

## 12. Frontend review record

Review recorded: 30 November 2026.
Tracking Issue: #98.

Member 1 supports the ownership split and separation of case decisions
from confirmed financial execution.

The initial acknowledgement was based on the supplied summary.
Detailed document-level contract acceptance remains pending review.
No completed frontend implementation is established by this record.

### Proposed screens and disclosure

- Participant case lists, creation, details/history and permitted responses.
- Separate administrator review and decision screens.
- Explicit participant and administrator response-field allowlists.
- Internal notes and restricted evidence excluded from participant responses.
- Backend-provided action permissions, with authorization enforced by Dispute.
- Loading, empty, validation, forbidden, unavailable and concurrent-update states.

Displayed action permissions guide the UI only.
The backend must reauthorize every submitted action.

### Proposed financial wording

- Decision recorded - payment action pending.
- Payment action processing.
- Payment status unavailable.
- Payment outcome unconfirmed - checking status.
- Refund confirmed, only after Payment confirms that specific outcome.
- Funds released, only after Payment confirms that specific outcome.

Use pending wording only when a financial action is actually required
and has a corresponding tracked operation.
Disabled integration must be shown as unavailable, not processing.

An uncertain response must not appear as a confirmed failure or invite
a duplicate financial action. Recovery retrieves the existing operation's
status under the reviewed contract.

Case decisions and financial execution remain separately displayed.

### Browser updates

Browsers receive authorized API/WebSocket data through the reviewed BFF flow.
Duplicate or older updates must not overwrite newer displayed state.
A detected version gap triggers an authorized state reload.
Restricted internal events must not be exposed to fill participant-feed gaps.

### Remaining agreement

Action permissions, disclosure fields, lifecycle/status mappings, evidence
access and financial-operation recovery remain subject to detailed review.

Synthetic screens may proceed with explicit labels.
Financial dispatch, Notification delivery, evidence uploads and live
integration remain disconnected.
