# Dispute-Payment coordination v1 - proposal

Status: PROPOSED - pending Member 3 and domain/security review.
Dispute owner: Member 4.
Payment owner: Member 3.
Updated: 30 November 2026.

Related documents:

- payment-v1.md
- disputes-v1.md
- ../architecture/dispute-data-model-v1.md

No routes, credentials or financial actions are enabled by this document.

## 1. Existing implementation boundary

Payment has internal funding, approval, hold and release foundations,
protected ledger records, an outbox and an internal payout simulator.

These do not establish an authorized Dispute-Payment HTTP integration.
Refund execution and real provider payouts must not be assumed available.

Dispute must not access Payment's database.

Payment owns financial eligibility, commission, rounding, ledger records,
settlement amounts and all financial execution.

## 2. Proposed operations

Propose a private service contract with:

- Submit a financial coordination operation.
- Look up an operation using its stable caller-scoped operation ID.

Exact paths and transport remain subject to Member 3 review.
Do not expose repository methods directly as controllers.

The initial integration should consider only:

- PLACE_DISPUTE_HOLD
- REMOVE_DISPUTE_HOLD

Both capabilities remain disabled until explicitly implemented and reviewed.

Refund and release requests require separate action contracts.
Removing a hold does not itself authorize or execute release.

## 3. Service identity and authority

Require authenticated service identity and explicit operation permissions.
Browser JWTs and caller-supplied identity headers are not service credentials.

Derive caller scope from validated service authentication.

A service credential does not establish authority over an arbitrary payment.
Payment must validate assignment/payment binding and the authority required
for the requested action.

The reviewed authority proof must bind:

- Calling service.
- Requested action.
- Assignment and payment.
- Dispute and decision reference where applicable.
- Validity period or authoritative revision where applicable.

Proof format, freshness, revocation and race handling remain OPEN.
A plain disputeId or decisionId is not sufficient authority.

Missing or unavailable required authority checks prevent execution.

## 4. Proposed submission

Fields:

| Field | Purpose |
|---|---|
| operationId | Stable Dispute-generated operation identifier |
| disputeId | Case reference |
| decisionId | Required for decision-based actions; otherwise null |
| assignmentId | Authoritative assignment binding |
| paymentId | Intended Payment record |
| action | Reviewed action code |
| holdReference | Required when removing a specific confirmed hold |
| authorityReference | Reference defined by the reviewed authority contract |

Require Idempotency-Key equal to operationId under this proposal.
Reject unexpected properties.

Do not accept caller-calculated commission, payout amounts, balances,
publisher identity or worker identity as financial truth.

Identifiers, bounds and authority representation require final agreement.

Correlation/request IDs are troubleshooting references.
They are not replacements for the durable operation identity.

## 5. Idempotency

Payment scopes operation identity to the validated service caller.

The immutable binding includes action, assignment, payment, dispute,
decision and hold reference where applicable.

- Identical authorized retry returns the existing operation.
- Reuse with different binding returns 409.
- Concurrent retries must not execute the action twice.
- Operation lookup is restricted to the original authorized caller scope.

Define separately whether refreshed transport authentication or renewed
authority proof may accompany an identical operation retry.
Expired proof must not cause a second financial execution.

Persist the operation result and financial transition atomically in Payment.
Include ledger/outbox writes where the action requires them.

Retention and safe behavior after deduplication expiry require agreement.
Dispute must not resubmit an expired operation as a new operation merely
to recover an uncertain result.

## 6. Proposed response

Allowlisted fields:

- operationId
- disputeId
- assignmentId
- paymentId
- action
- status
- reasonCode, nullable
- holdReference, nullable
- paymentVersion
- createdAt
- updatedAt

Proposed status meanings:

| Status | Meaning |
|---|---|
| PENDING | Operation durably accepted; action not yet confirmed |
| CONFIRMED | Payment committed the specified action |
| REJECTED | Payment durably rejected this operation without executing it |
| UNKNOWN | Payment cannot yet establish the operation outcome |

Dispute may also record UNKNOWN locally when transport fails after
submission may have reached Payment.

CONFIRMED is action-specific.
A confirmed hold is not a refund, release or external payout.

Payment version serialization remains subject to agreement.
All timestamps use UTC ISO 8601.

No raw ledger, credentials, private participant data or provider errors
are returned.

## 7. HTTP and failure semantics

Proposed outcomes:

- 202 for a durably accepted PENDING operation.
- 200 for a known operation result or identical retry.
- 400 for invalid request syntax or fields.
- 401 for missing/invalid service authentication.
- 403 for a known unauthorized operation where disclosure permits.
- 404 for a missing or undisclosable lookup.
- 409 for operation-binding conflicts.
- 429 for rate limiting.
- 503 for unavailable storage or required dependencies.

Use safe code, message and opaque requestId errors.
All responses, including errors, use Cache-Control: no-store.

A timeout, connection loss or 5xx response does not prove no mutation occurred.
A 404 lookup alone does not prove that an in-flight submission cannot commit.

Business rejection uses a durable REJECTED operation result where possible.
It must not conceal an already executed or uncertain operation.

## 8. Submission and reconciliation

Dispute first persists the operation identity and immutable request binding.

A worker submits outside the local database transaction.
Workers use durable leases and fencing to prevent conflicting local updates.

After response:

- PENDING: retain the identity and schedule status lookup.
- CONFIRMED: record the action-specific confirmation.
- REJECTED: record the reason without claiming financial success.
- UNKNOWN or lost response: reconcile using the same operation identity.

Apply bounded retries with backoff and jitter.
After retry exhaustion, preserve uncertainty and require operational follow-up.

Do not treat retry exhaustion as rejection.
Do not automatically issue an inverse action as compensation.

Lookup consistency, in-flight visibility and retry-after behavior must be
specified by Payment before integration.

## 9. Concurrent holds, release and refunds

Payment serializes conflicting financial transitions in its own database.

Required behavior for review:

- A hold committed before release eligibility evaluation blocks release.
- A release committed first must not be described as frozen retroactively.
- A late hold returns a defined rejection or reviewed post-release outcome.
- Removing one dispute hold must not remove another hold reason.
- Duplicate hold placement must not create duplicate financial effects.
- Hold removal targets a specific Payment-issued hold reference.
- Refund/release interactions require explicit Payment rules.
- Dispute closure or withdrawal must not silently remove a hold.

The current boolean holdActive representation does not establish support
for multiple independently owned holds. Member 3 must confirm whether
additional Payment persistence is needed.

## 10. Case state versus financial state

Creating a case commits Dispute state only.
Display hold status as unavailable or pending until Payment confirms it.

Recording a decision commits a decision record only.
Financial execution remains separately tracked.

Closing a case requires a reviewed policy for outstanding PENDING or UNKNOWN
financial operations. Closure must not discard reconciliation work.

Financial actions remain unavailable while integration is disconnected.
Mocks must be labelled and cannot be reported as Payment confirmations.

## 11. Monetary representation

The proposed initial hold operations accept no amounts.

Future financial actions must use Payment-owned amounts and rules.
JSON monetary values follow payment-v1.md:

- Decimal strings containing integer minor units.
- Explicit currency.
- No floating-point amounts.
- No client-calculated commission.

Release, worker payable and external payout are distinct outcomes.

## 12. Required integration tests

- Invalid service credentials and insufficient operation authority.
- Incorrect assignment/payment/dispute binding.
- Identical retry and changed-payload conflict.
- Concurrent requests using the same operation ID.
- Hold versus release in both commit orders.
- Hold removal without clearing unrelated holds.
- Lost response after committed execution.
- Lookup while submission is in flight.
- Dependency failure and retry exhaustion.
- Crash recovery and stale-worker fencing.
- Reauthorization of retries and lookups.
- Retention boundary and uncertain-operation recovery.
- Safe errors, no-store headers and sensitive-log exclusion.

## 13. Decisions required from reviewers

Member 3:

- Supported initial actions and actual capability availability.
- Operation persistence, lookup consistency and financial concurrency.
- Hold references and independently owned hold reasons.
- Rejection codes, retention and reconciliation behavior.

Member 2 with Members 3 and 4:

- Authoritative assignment binding and action authority.
- Proof freshness, revocation and cross-service races.

Member 4 with Member 3:

- Service authentication, permissions, routing and rotation.
- Worker leases, retries, alerts and recovery procedures.

Member 1:

- Pending, unavailable, rejected and uncertain UI behavior.
- Wording that distinguishes case status from financial execution.

No live financial integration is approved by this proposal.

## 14. Member 3 review record

Review recorded: 30 November 2026.
Tracking Issue: #98.

Member 3 supports proceeding with the isolated Dispute foundation using
clearly labelled test doubles.

This supports the proposed direction. It does not establish implemented
or enabled financial or Notification integration.

### Supported Payment boundaries

- Payment retains financial authority, execution and concurrency control.
- A Dispute decision does not automatically execute a refund or release.
- Initial coordination covers placing and removing a specific dispute hold.
- Removing a hold does not itself authorize release.
- Financial requests require durable caller-scoped operation identities
  and immutable request bindings.
- Authorized status lookup reconciles lost responses using the same
  operation identity.
- Hold placement and release require shared Payment-side concurrency controls.
- If release commits first, a later hold must not claim funds were frozen.

### Confirmed integration blocker

Member 3 confirmed that Payment currently uses a boolean holdActive field.

Independently owned hold records must be implemented before supporting
Dispute integration. Removing one dispute hold must not clear another
restriction.

This work belongs to Member 3 / Payment.
This review does not establish that the required hold records exist.

### Notification boundary

Member 3 supports minimal Dispute events and durable consumer deduplication.

The email-verification endpoint cannot deliver dispute notifications.
A separate consumer and authorized recipient-resolution contract remain
required.

Payment and Notification remain NestJS/TypeScript services.
Member 3 is starting Operations in Spring Boot/Java.

Member 3 retains the Payment/Notification side of Dispute integration
and will coordinate interfaces with Members 2 and 4.

### Outstanding work

- Implement independently owned Payment holds.
- Finalize authority, binding, lookup and reconciliation contracts.
- Implement and test hold/release concurrency.
- Implement the separate Notification consumer.
- Agree current recipient and disclosure resolution.
- Verify integration before enabling dispatch or delivery.

Financial dispatch and Notification delivery remain disabled.
Evidence uploads and live integration also remain disabled.
